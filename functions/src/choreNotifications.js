const functions = require("firebase-functions/v1");
const { FieldValue, Timestamp } = require("firebase-admin/firestore");
const { db, publicOnCall } = require("./core");
const { childDocsForChore, getFamilyMemberDocs, getMember, getParentMembership, normalizeName, requireParentChore } = require("./members");
const { loadPushRecipients, sendPushNotifications, sendPushNotificationsSafely } = require("./push/send");
const { DEFAULT_TIMEZONE } = require("./time");

const OPEN_CHORE_STATUSES = new Set(["pending", "in_progress", "redo"]);

function normalizeChoreIds(value) {
  if (!Array.isArray(value)) {
    throw new functions.https.HttpsError("invalid-argument", "choreIds must be an array.");
  }
  const choreIds = Array.from(
    new Set(value.map((item) => normalizeName(item)).filter(Boolean))
  );
  if (!choreIds.length || choreIds.length > 100 || choreIds.some((id) => id.length > 128)) {
    throw new functions.https.HttpsError(
      "invalid-argument",
      "Provide between 1 and 100 valid chore IDs."
    );
  }
  return choreIds;
}

function formatChoreDueAt(chore) {
  const dueAt = chore?.dueAt?.toDate ? chore.dueAt.toDate() : null;
  if (!dueAt) return "soon";
  return new Intl.DateTimeFormat("en-US", {
    timeZone: DEFAULT_TIMEZONE,
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(dueAt);
}

function summarizeChoreTitles(titles) {
  if (titles.length === 1) return titles[0];
  if (titles.length === 2) return titles[0] + " and " + titles[1];
  return titles[0] + ", " + titles[1] + ", and " + (titles.length - 2) + " more";
}

const notifyChoreSubmittedHandler = async (data, context) => {
  if (!context.auth) {
    throw new functions.https.HttpsError("unauthenticated", "Sign in required.");
  }

  const choreId = String(data?.choreId ?? "").trim();
  if (!choreId || choreId.length > 128) {
    throw new functions.https.HttpsError("invalid-argument", "A valid choreId is required.");
  }

  const [member, choreSnap] = await Promise.all([
    getMember(context.auth.uid),
    db.collection("chores").doc(choreId).get(),
  ]);
  if (!member || !choreSnap.exists) {
    throw new functions.https.HttpsError("not-found", "Member or chore not found.");
  }

  const chore = choreSnap.data();
  if (
    chore.familyCode !== member.familyCode ||
    chore.status !== "submitted" ||
    chore.completedByUid !== context.auth.uid
  ) {
    throw new functions.https.HttpsError("permission-denied", "Only the submitter can send this notification.");
  }

  const parentDocs = await getFamilyMemberDocs(member.familyCode, "parent");
  const recipients = (await loadPushRecipients(parentDocs)).map((recipient) => ({
    ...recipient,
    title: chore.isExtra === true ? "Extra Chore! ⭐" : "Chore Submitted! 📸",
    body: chore.isExtra === true
      ? member.displayName + " did an extra chore: " + chore.title + ". Review it now!"
      : member.displayName + " finished " + chore.title + ". Review it now!",
    data: { type: "chore-submitted", choreId },
  }));

  return sendPushNotifications(recipients, "chore-submitted");
};

const notifyChoreDecisionHandler = async (data, context) => {
  if (!context.auth) {
    throw new functions.https.HttpsError("unauthenticated", "Sign in required.");
  }

  const [choreId] = normalizeChoreIds([data?.choreId]);
  const { parent, chore } = await requireParentChore(context.auth.uid, choreId);
  if (chore.status !== "approved" && chore.status !== "redo" && chore.status !== "declined") {
    throw new functions.https.HttpsError(
      "failed-precondition",
      "Only approved, redo, or declined chores can send decision notifications."
    );
  }

  const childDocs = await getFamilyMemberDocs(parent.familyCode, "child");
  const targetDocs = childDocsForChore(chore, childDocs);
  const consistencyBonus = Math.min(
    100000,
    Math.max(0, Number(data?.consistencyBonus) || 0)
  );
  const isApproved = chore.status === "approved";
  const isDeclined = chore.status === "declined";
  const type = isApproved ? "chore-approved" : isDeclined ? "chore-declined" : "chore-redo";
  const recipients = (await loadPushRecipients(targetDocs)).map((recipient) => ({
    ...recipient,
    title: isApproved ? "Chore Approved! ✅" : isDeclined ? "Extra Chore Not Approved" : "Chore Needs Another Try",
    body: isApproved
      ? chore.title + " was approved. You earned " + (Number(chore.points) || 0) + " points" +
        (consistencyBonus ? " plus a " + consistencyBonus + "-point consistency bonus!" : "!")
      : isDeclined
        ? chore.title + ": " + (normalizeName(chore.feedback) || "A parent didn't approve this one.")
        : chore.title + ": " + (normalizeName(chore.feedback) || "Please check the chore and try again."),
    data: { type, choreId },
  }));

  return sendPushNotifications(recipients, type);
};

const notifyChoreAssignedHandler = async (data, context) => {
  if (!context.auth) {
    throw new functions.https.HttpsError("unauthenticated", "Sign in required.");
  }

  const [choreId] = normalizeChoreIds([data?.choreId]);
  const { parent, chore } = await requireParentChore(context.auth.uid, choreId);
  if (!OPEN_CHORE_STATUSES.has(chore.status)) {
    throw new functions.https.HttpsError(
      "failed-precondition",
      "Only open chores can send assignment notifications."
    );
  }

  // A chore can be assigned to a parent too, so look the assignee up among
  // everyone in the family. Nobody needs a push for a chore they gave themselves.
  const [childDocs, parentDocs] = await Promise.all([
    getFamilyMemberDocs(parent.familyCode, "child"),
    getFamilyMemberDocs(parent.familyCode, "parent"),
  ]);
  const targetDocs = chore.isBounty === true && !chore.assignedToUid
    ? childDocs
    : childDocsForChore(chore, [...childDocs, ...parentDocs]);
  const otherTargets = targetDocs.filter((memberDoc) => memberDoc.id !== context.auth.uid);
  if (!otherTargets.length) {
    return { attempted: 0, accepted: 0, failed: 0, skipped: "self-or-none" };
  }

  const loaded = await loadPushRecipients(otherTargets);
  if (!loaded.length) {
    // Not an error: the chore was assigned fine, the kid's phone just isn't
    // registered for pushes yet. Tell the parent who, so they can fix it.
    console.log("[push] no registered device", { source: "chore-assigned", targets: otherTargets.length });
    return {
      attempted: 0,
      accepted: 0,
      failed: 0,
      noDevice: otherTargets.map((memberDoc) => normalizeName(memberDoc.data()?.displayName) || "Someone"),
    };
  }
  const recipients = loaded.map((recipient) => ({
    ...recipient,
    title: chore.isBounty === true ? "New Bounty!" : "New Chore Assigned",
    body: chore.isBounty === true
      ? chore.title + " is worth " + (Number(chore.points) || 0) + " points."
      : chore.title + " is due " + formatChoreDueAt(chore) + ".",
    data: { type: "chore-assigned", choreId },
  }));

  return sendPushNotifications(recipients, "chore-assigned");
};

const sendChoreRemindersHandler = async (data, context) => {
  if (!context.auth) {
    throw new functions.https.HttpsError("unauthenticated", "Sign in required.");
  }

  const choreIds = normalizeChoreIds(data?.choreIds);
  const parent = await getParentMembership(context.auth.uid);
  if (!parent || parent.role !== "parent") {
    throw new functions.https.HttpsError("permission-denied", "Parent access required.");
  }

  const choreSnapshots = await db.getAll(
    ...choreIds.map((choreId) => db.collection("chores").doc(choreId))
  );
  const chores = choreSnapshots.map((snapshot) => {
    if (!snapshot.exists) {
      throw new functions.https.HttpsError("not-found", "One or more chores were not found.");
    }
    const chore = snapshot.data();
    if (chore.familyCode !== parent.familyCode) {
      throw new functions.https.HttpsError(
        "permission-denied",
        "One or more chores belong to another family."
      );
    }
    if (!OPEN_CHORE_STATUSES.has(chore.status)) {
      throw new functions.https.HttpsError(
        "failed-precondition",
        "Only open chores can receive reminders."
      );
    }
    return chore;
  });

  const childDocs = await getFamilyMemberDocs(parent.familyCode, "child");
  const titlesByUid = new Map();

  chores.forEach((chore) => {
    childDocsForChore(chore, childDocs).forEach((memberDoc) => {
      const titles = titlesByUid.get(memberDoc.id) || [];
      if (!titles.includes(chore.title)) {
        titles.push(chore.title);
      }
      titlesByUid.set(memberDoc.id, titles);
    });
  });

  const recipientDocs = childDocs.filter((memberDoc) => titlesByUid.has(memberDoc.id));
  const recipients = (await loadPushRecipients(recipientDocs)).map((recipient) => {
    const titles = titlesByUid.get(recipient.memberUid) || [];
    const relevantChoreIds = chores
      .filter((chore) => childDocsForChore(chore, childDocs).some((docSnap) => docSnap.id === recipient.memberUid))
      .map((chore) => chore.id);
    return {
      ...recipient,
      title: "Chore Reminder",
      body: titles.length === 1
        ? titles[0] + " is still open."
        : "You still have " + titles.length + " open chores: " + summarizeChoreTitles(titles) + ".",
      data: {
        type: "chore-reminder",
        ...(relevantChoreIds.length === 1 ? { choreId: relevantChoreIds[0] } : {}),
      },
    };
  });

  return sendPushNotifications(recipients, "chore-reminder");
};

exports.notifyChoreSubmittedApi = publicOnCall(notifyChoreSubmittedHandler);
exports.notifyChoreDecisionApi = publicOnCall(notifyChoreDecisionHandler);
exports.notifyChoreAssignedApi = publicOnCall(notifyChoreAssignedHandler);
exports.sendChoreRemindersApi = publicOnCall(sendChoreRemindersHandler);

// ---- Scheduled chore notifications ---------------------------------------
// Chores made by a schedule (choreTemplates) get an `assignNotifyAt` time.
// Templates are created up to 30 hours ahead, so instead of pinging kids at
// odd hours we notify at 7 AM family time (or at the due time, if that is
// earlier). The field is removed once the notification is handled.

async function sendScheduledChoreNotifications() {
  const now = new Date();
  const snap = await db
    .collection("chores")
    .where("assignNotifyAt", "<=", Timestamp.fromDate(now))
    .limit(400)
    .get();
  if (snap.empty) return null;

  // Clear the marker first so a retry or overlapping run never double-sends.
  const batch = db.batch();
  snap.docs.forEach((docSnap) => {
    batch.update(docSnap.ref, {
      assignNotifyAt: FieldValue.delete(),
      assignNotifiedAt: FieldValue.serverTimestamp(),
    });
  });
  await batch.commit();

  const choresByFamily = new Map();
  snap.docs.forEach((docSnap) => {
    const chore = { id: docSnap.id, ...docSnap.data() };
    if (!chore.familyCode || chore.archived === true || !OPEN_CHORE_STATUSES.has(chore.status)) return;
    const list = choresByFamily.get(chore.familyCode) || [];
    list.push(chore);
    choresByFamily.set(chore.familyCode, list);
  });

  for (const [familyCode, chores] of choresByFamily) {
    const childDocs = await getFamilyMemberDocs(familyCode, "child");
    const choresByUid = new Map();
    chores.forEach((chore) => {
      childDocsForChore(chore, childDocs).forEach((memberDoc) => {
        const list = choresByUid.get(memberDoc.id) || [];
        list.push(chore);
        choresByUid.set(memberDoc.id, list);
      });
    });

    const recipientDocs = childDocs.filter((memberDoc) => choresByUid.has(memberDoc.id));
    const recipients = (await loadPushRecipients(recipientDocs)).map((recipient) => {
      const kidChores = choresByUid.get(recipient.memberUid) || [];
      const titles = Array.from(new Set(kidChores.map((chore) => normalizeName(chore.title) || "A chore")));
      const allBounties = kidChores.every((chore) => chore.isBounty === true);
      let title;
      let body;
      if (kidChores.length === 1) {
        const chore = kidChores[0];
        title = chore.isBounty === true ? "New Bounty!" : "New Chore Assigned";
        body = chore.isBounty === true
          ? titles[0] + " is worth " + (Number(chore.points) || 0) + " points."
          : titles[0] + " is due " + formatChoreDueAt(chore) + ".";
      } else {
        title = allBounties ? "New Bounties!" : "New Chores Assigned";
        body = "You have " + kidChores.length + " new " + (allBounties ? "bounties" : "chores") +
          ": " + summarizeChoreTitles(titles) + ".";
      }
      return {
        ...recipient,
        title,
        body,
        data: {
          type: "chore-assigned",
          ...(kidChores.length === 1 ? { choreId: kidChores[0].id } : {}),
        },
      };
    });

    await sendPushNotificationsSafely(recipients, "chore-scheduled", { familyCode });
  }

  return null;
}

exports.sendScheduledChoreNotifications = functions.pubsub
  .schedule("every 15 minutes")
  .timeZone(DEFAULT_TIMEZONE)
  .onRun(async () => sendScheduledChoreNotifications());
