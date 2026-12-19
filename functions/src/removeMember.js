const functions = require("firebase-functions/v1");
const { FieldValue } = require("firebase-admin/firestore");
const { getAuth } = require("firebase-admin/auth");
const { db, publicOnCall } = require("./core");
const { getMember, normalizeKnownRole, normalizeName, requireVerifiedEmail } = require("./members");

// ---- Removing a family member ---------------------------------------------
// A parent can remove a kid (or, if they own the family, another parent): for
// example a child who left, or a lost phone. The member's profile, push token,
// open chores, schedules, routines and pending reward requests are deleted.
// Approved chore history and points logs stay so past records still add up.
// Kids join anonymously, so their sign-in account is deleted as well; the
// phone is signed out by the app as soon as it sees its profile disappear.

const OPEN_OR_SUBMITTED_CHORE_STATUSES = new Set(["pending", "in_progress", "redo", "submitted"]);

async function commitInChunks(operations) {
  const chunkSize = 400;
  for (let i = 0; i < operations.length; i += chunkSize) {
    const batch = db.batch();
    operations.slice(i, i + chunkSize).forEach((apply) => apply(batch));
    await batch.commit();
  }
}

async function removeFamilyMemberData(memberUid, familyCode) {
  const sameFamily = (docSnap) => docSnap.data()?.familyCode === familyCode;
  const [choresSnap, templatesSnap, routinesSnap, completionsSnap, redemptionsSnap, eventsSnap] =
    await Promise.all([
      db.collection("chores").where("assignedToUid", "==", memberUid).get(),
      db.collection("choreTemplates").where("assignedToUid", "==", memberUid).get(),
      db.collection("routines").where("assignedToUid", "==", memberUid).get(),
      db.collection("routineCompletions").where("assignedToUid", "==", memberUid).get(),
      db.collection("redemptions").where("requesterUid", "==", memberUid).get(),
      db.collection("calendarEvents").where("assignedToUids", "array-contains", memberUid).get(),
    ]);

  const operations = [];
  const counts = { chores: 0, bountiesReopened: 0, schedules: 0, routines: 0, rewardRequests: 0 };

  choresSnap.docs.filter(sameFamily).forEach((docSnap) => {
    const chore = docSnap.data();
    if (!OPEN_OR_SUBMITTED_CHORE_STATUSES.has(chore.status)) {
      // Approved history stays, but it must not roll over into new chores for
      // someone who is gone. A repeating bounty keeps going for the others.
      if (chore.archivedAt != null) return;
      if (chore.isBounty === true && chore.repeat && chore.repeat !== "none") {
        operations.push((batch) => batch.update(docSnap.ref, { assignedToUid: null, assignedTo: "" }));
      } else {
        operations.push((batch) => batch.update(docSnap.ref, {
          archived: true,
          archivedAt: FieldValue.serverTimestamp(),
        }));
      }
      return;
    }
    if (chore.isBounty === true) {
      // Put a claimed bounty back on the board for the other kids.
      counts.bountiesReopened += 1;
      operations.push((batch) => batch.update(docSnap.ref, {
        assignedToUid: null,
        assignedTo: "",
        status: "pending",
        completedBy: FieldValue.delete(),
        completedByUid: FieldValue.delete(),
        completedAt: FieldValue.delete(),
        photoUrls: [],
      }));
      return;
    }
    counts.chores += 1;
    operations.push((batch) => batch.delete(docSnap.ref));
  });

  templatesSnap.docs.filter(sameFamily).forEach((docSnap) => {
    counts.schedules += 1;
    operations.push((batch) => batch.delete(docSnap.ref));
  });
  routinesSnap.docs.filter(sameFamily).forEach((docSnap) => {
    counts.routines += 1;
    operations.push((batch) => batch.delete(docSnap.ref));
  });
  completionsSnap.docs.filter(sameFamily).forEach((docSnap) => {
    operations.push((batch) => batch.delete(docSnap.ref));
  });
  redemptionsSnap.docs
    .filter((docSnap) => sameFamily(docSnap) && docSnap.data()?.status === "pending")
    .forEach((docSnap) => {
      counts.rewardRequests += 1;
      operations.push((batch) => batch.delete(docSnap.ref));
    });
  eventsSnap.docs.filter(sameFamily).forEach((docSnap) => {
    operations.push((batch) => batch.update(docSnap.ref, {
      assignedToUids: FieldValue.arrayRemove(memberUid),
    }));
  });

  // The profile goes last, so a failure part way leaves the member visible
  // to the parent, who can simply try again.
  operations.push((batch) => batch.delete(db.collection("memberPrivate").doc(memberUid)));
  operations.push((batch) => batch.delete(db.collection("membersPublic").doc(memberUid)));
  operations.push((batch) => batch.delete(db.collection("members").doc(memberUid)));

  await commitInChunks(operations);
  return counts;
}

const removeFamilyMemberHandler = async (data, context) => {
  if (!context.auth) {
    throw new functions.https.HttpsError("unauthenticated", "Sign in required.");
  }
  requireVerifiedEmail(context, "A verified parent email is required to remove family members.");

  const callerUid = context.auth.uid;
  const memberUid = normalizeName(data?.memberUid);
  if (!memberUid || memberUid.length > 128) {
    throw new functions.https.HttpsError("invalid-argument", "memberUid is required.");
  }
  if (memberUid === callerUid) {
    throw new functions.https.HttpsError(
      "failed-precondition",
      "You can't remove yourself. Use Sign Out instead."
    );
  }

  const caller = await getMember(callerUid);
  if (!caller || normalizeKnownRole(caller.role) !== "parent" || !caller.familyCode) {
    throw new functions.https.HttpsError("permission-denied", "Parent access required.");
  }
  const familyCode = caller.familyCode;

  const [target, familySnap] = await Promise.all([
    getMember(memberUid),
    db.collection("families").doc(familyCode).get(),
  ]);
  if (!target || target.familyCode !== familyCode) {
    throw new functions.https.HttpsError("not-found", "That person isn't in your family.");
  }
  const ownerUid = familySnap.exists ? familySnap.data()?.ownerUid : null;
  if (memberUid === ownerUid) {
    throw new functions.https.HttpsError(
      "permission-denied",
      "The parent who created the family can't be removed."
    );
  }
  // Older records may say "Parent"; anything that isn't clearly a child is
  // treated as a parent so only the family creator can remove it.
  const targetRole = normalizeKnownRole(target.role);
  if (targetRole !== "child" && callerUid !== ownerUid) {
    throw new functions.https.HttpsError(
      "permission-denied",
      "Only the parent who created the family can remove another parent."
    );
  }

  const removed = await removeFamilyMemberData(memberUid, familyCode);

  // Kids sign in anonymously; without the family link that account is useless,
  // so delete it. Parents keep their email account and can join again later.
  let signInDeleted = false;
  try {
    const authUser = await getAuth().getUser(memberUid);
    if (!authUser.providerData || authUser.providerData.length === 0) {
      await getAuth().deleteUser(memberUid);
      signInDeleted = true;
    } else {
      await getAuth().revokeRefreshTokens(memberUid);
    }
  } catch (error) {
    if (error?.code !== "auth/user-not-found") {
      console.warn("removeFamilyMember: sign-in cleanup failed", { error: error?.message });
    }
  }

  console.info("removeFamilyMember", { familyCode, role: targetRole, ...removed, signInDeleted });
  return { removed: true, displayName: normalizeName(target.displayName), ...removed };
};

exports.removeFamilyMemberApi = publicOnCall(removeFamilyMemberHandler);

// ---- One phone, one member's push token ---------------------------------
// When someone signs in on a phone that another member used before, the same
// device token would otherwise stay on both members and the new person would
// get the old member's notifications too (for example after a sign-out that
// happened offline). The most recent writer of a token keeps it.

async function releaseTokenFromOtherMembers(field, token, ownerUid) {
  if (typeof token !== "string" || !token) return 0;
  const snap = await db.collection("memberPrivate").where(field, "==", token).get();
  const others = snap.docs.filter((docSnap) => docSnap.id !== ownerUid);
  await Promise.all(others.map(async (docSnap) => {
    const otherField = field === "pushToken" ? "fcmToken" : "pushToken";
    const otherToken = docSnap.data()?.[otherField];
    try {
      if (typeof otherToken === "string" && otherToken) {
        await docSnap.ref.update({ [field]: FieldValue.delete() });
      } else {
        await docSnap.ref.delete();
      }
    } catch (error) {
      console.warn("releaseSharedPushTokens: cleanup skipped", { error: error?.message });
    }
  }));
  return others.length;
}

exports.releaseSharedPushTokens = functions.firestore
  .document("memberPrivate/{uid}")
  .onWrite(async (change, context) => {
    if (!change.after.exists) return null;
    const before = change.before.exists ? change.before.data() || {} : {};
    const after = change.after.data() || {};
    let released = 0;
    if (after.pushToken && after.pushToken !== before.pushToken) {
      released += await releaseTokenFromOtherMembers("pushToken", after.pushToken, context.params.uid);
    }
    if (after.fcmToken && after.fcmToken !== before.fcmToken) {
      released += await releaseTokenFromOtherMembers("fcmToken", after.fcmToken, context.params.uid);
    }
    if (released) console.info("releaseSharedPushTokens", { released });
    return null;
  });
