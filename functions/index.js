const functions = require("firebase-functions/v1");
const { initializeApp } = require("firebase-admin/app");
const { FieldValue, Timestamp, getFirestore } = require("firebase-admin/firestore");
const { getMessaging } = require("firebase-admin/messaging");
const { getAuth } = require("firebase-admin/auth");
const crypto = require("crypto");
const { findMissedScheduleCopies, MISSABLE_STATUSES } = require("./missedChores");
const {
  normalizeExtraChoreSettings,
  buildExtraChoreOptions,
  parseExtraChoreRequest,
  resolveTimeZone,
} = require("./extraChores");

initializeApp();

const db = getFirestore();
const messaging = getMessaging();
const publicHttps = functions.runWith({ invoker: "public" });

// firebase-functions v1 does not serialize an `invoker` option for callable
// triggers. Wrap the callable protocol in a public HTTPS trigger so Firebase
// deploys the required allUsers invoker binding while auth is still verified
// by the callable handler below.
function publicOnCall(handler) {
  const callable = functions.https.onCall(handler);
  return publicHttps.https.onRequest((request, response) => callable(request, response));
}

const INVITE_TTL_HOURS_DEFAULT = 168; // 7 days
const INVITE_USES_DEFAULT = 1;
const DEFAULT_TIMEZONE = "America/Chicago";
const TEMPLATE_LOOKAHEAD_HOURS = 30;

function normalizeSteps(steps) {
  if (!Array.isArray(steps)) return [];
  return steps.map((s) => {
    const text = String(s);
    return text.startsWith("✓ ") ? text.slice(2) : text;
  });
}

function getTimeZoneParts(date, timeZone) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return {
    year: Number(values.year),
    month: Number(values.month),
    day: Number(values.day),
    hour: Number(values.hour),
    minute: Number(values.minute),
  };
}

function zonedDateTimeToDate(year, month, day, hour, minute, timeZone) {
  const desiredUtc = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  let guess = desiredUtc;

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const parts = getTimeZoneParts(new Date(guess), timeZone);
    const representedUtc = Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
      0,
      0
    );
    guess -= representedUtc - desiredUtc;
  }

  return new Date(guess);
}

function nextTemplateDueAt(schedule, afterDate) {
  const weekdays = new Set(Array.isArray(schedule?.weekdays) ? schedule.weekdays : []);
  if (!weekdays.size) return null;

  const timeZone = schedule.timezone || DEFAULT_TIMEZONE;
  const localParts = getTimeZoneParts(afterDate, timeZone);
  const localDay = new Date(Date.UTC(localParts.year, localParts.month - 1, localParts.day));

  for (let offset = 0; offset < 14; offset += 1) {
    const candidateDay = new Date(localDay.getTime());
    candidateDay.setUTCDate(candidateDay.getUTCDate() + offset);
    if (!weekdays.has(candidateDay.getUTCDay())) continue;
    const candidate = zonedDateTimeToDate(
      candidateDay.getUTCFullYear(),
      candidateDay.getUTCMonth() + 1,
      candidateDay.getUTCDate(),
      Number(schedule.hour) || 0,
      Number(schedule.minute) || 0,
      timeZone
    );
    if (candidate.getTime() > afterDate.getTime()) return candidate;
  }

  return null;
}

function templateDateKey(date, timeZone) {
  const parts = getTimeZoneParts(date, timeZone || DEFAULT_TIMEZONE);
  return `${parts.year}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`;
}

async function materializeActiveChoreTemplates() {
  const templatesSnap = await db.collection("choreTemplates").where("active", "==", true).get();
  if (templatesSnap.empty) return null;

  const now = new Date();
  const horizon = new Date(now.getTime() + TEMPLATE_LOOKAHEAD_HOURS * 60 * 60 * 1000);

  for (const templateSnap of templatesSnap.docs) {
    await db.runTransaction(async (tx) => {
      const freshSnap = await tx.get(templateSnap.ref);
      if (!freshSnap.exists) return;
      const template = freshSnap.data();
      if (template.active !== true) return;

      let dueAt = template.nextDueAt?.toDate ? template.nextDueAt.toDate() : null;
      if (!dueAt) {
        dueAt = nextTemplateDueAt(template.schedule, new Date(now.getTime() - 60 * 1000));
      }
      const pending = [];
      while (dueAt && dueAt.getTime() <= horizon.getTime() && pending.length < 14) {
        const scheduledDate = templateDateKey(dueAt, template.schedule?.timezone);
        pending.push({
          dueAt,
          scheduledDate,
          ref: db.collection("chores").doc(`${freshSnap.id}_${scheduledDate}`),
        });
        dueAt = nextTemplateDueAt(template.schedule, dueAt);
      }

      // A parent editing or resuming a schedule in the app can already have made
      // one of these days' chores; skip those instead of failing the whole run.
      const existing = pending.length ? await tx.getAll(...pending.map((item) => item.ref)) : [];

      pending.forEach(({ dueAt: occurrenceDueAt, scheduledDate, ref: occurrenceRef }, index) => {
        if (existing[index]?.exists) return;
        tx.create(occurrenceRef, {
          title: template.title || "",
          description: template.description || "",
          points: Number(template.points) || 0,
          assignedTo: template.assignedTo || "",
          assignedToUid: template.assignedToUid || null,
          familyCode: template.familyCode,
          status: "pending",
          createdAt: FieldValue.serverTimestamp(),
          repeat: "none",
          dueAt: Timestamp.fromDate(occurrenceDueAt),
          steps: normalizeSteps(template.steps),
          photoUrls: [],
          completedBy: null,
          completedByUid: null,
          completedAt: null,
          feedback: null,
          archived: false,
          archivedAt: null,
          isBounty: template.isBounty === true,
          required: template.required !== false,
          templateId: freshSnap.id,
          scheduledDate,
          assignNotifyAt: Timestamp.fromDate(
            scheduledChoreNotifyAt(occurrenceDueAt, occurrenceDueAt, template.schedule?.timezone)
          ),
        });
      });

      if (dueAt) {
        tx.update(freshSnap.ref, {
          nextDueAt: Timestamp.fromDate(dueAt),
          updatedAt: FieldValue.serverTimestamp(),
        });
      }
    });

    try {
      await markMissedScheduleCopies(templateSnap.id, templateSnap.data()?.schedule?.timezone, now);
    } catch (error) {
      console.error("Marking missed chores failed for template", templateSnap.id, error);
    }
  }

  return null;
}

// Once a schedule's next copy is due today, the older copy the kid never
// turned in is marked missed so it leaves the kid's Today screen. Parents
// still see it in "Missed this week" and can give credit for it late.
async function markMissedScheduleCopies(templateId, timeZone, now) {
  const snap = await db
    .collection("chores")
    .where("templateId", "==", templateId)
    .where("archivedAt", "==", null)
    .get();
  if (snap.empty) return 0;

  const todayKey = templateDateKey(now, timeZone);
  const missedIds = findMissedScheduleCopies(
    templateId,
    snap.docs.map((docSnap) => ({ id: docSnap.id, ...docSnap.data() })),
    todayKey
  );
  if (!missedIds.length) return 0;

  return db.runTransaction(async (tx) => {
    const refs = missedIds.map((id) => db.collection("chores").doc(id));
    const fresh = await tx.getAll(...refs);
    let marked = 0;
    fresh.forEach((docSnap) => {
      // The kid may have turned it in a moment ago; never undo that.
      if (!docSnap.exists || !MISSABLE_STATUSES.has(docSnap.data()?.status)) return;
      tx.update(docSnap.ref, {
        status: "missed",
        missedAt: FieldValue.serverTimestamp(),
      });
      marked += 1;
    });
    return marked;
  });
}

async function rollRepeatingChores(repeat, computeNextDueAt) {
  const snap = await db
    .collection("chores")
    .where("status", "==", "approved")
    .where("repeat", "==", repeat)
    .where("archivedAt", "==", null)
    .get();

  if (snap.empty) return null;

  const docs = snap.docs;
  const chunkSize = 200; // 2 writes per chore => 400 ops per batch
  const now = FieldValue.serverTimestamp();
  const rolledAt = new Date();

  for (let i = 0; i < docs.length; i += chunkSize) {
    const batch = db.batch();
    const slice = docs.slice(i, i + chunkSize);

    slice.forEach((docSnap) => {
      const data = docSnap.data();
      const dueAt = data?.dueAt?.toDate ? data.dueAt.toDate() : null;
      const nextDueAt = computeNextDueAt(dueAt);

      const newRef = db.collection("chores").doc();
      batch.set(newRef, {
        title: data.title || "",
        description: data.description || "",
        points: Number(data.points) || 0,
        assignedTo: data.assignedTo || "",
        assignedToUid: data.assignedToUid || null,
        familyCode: data.familyCode,
        status: "pending",
        createdAt: now,
        repeat: data.repeat || repeat,
        dueAt: nextDueAt,
        steps: normalizeSteps(data.steps),
        photoUrls: [],
        completedBy: null,
        completedAt: null,
        feedback: null,
        archived: false,
        archivedAt: null,
        sourceChoreId: docSnap.id,
        isBounty: data.isBounty === true,
        required: data.required !== false && data.isBounty !== true,
        assignNotifyAt: Timestamp.fromDate(
          scheduledChoreNotifyAt(rolledAt, nextDueAt?.toDate ? nextDueAt.toDate() : null)
        ),
      });

      batch.update(docSnap.ref, { archivedAt: now, archived: true });
    });

    await batch.commit();
  }

  return null;
}

function normalizeName(name) {
  return String(name || "").trim();
}

function normalizeDisplayName(name) {
  const displayName = normalizeName(name);
  if (!displayName || displayName.length > 80) {
    throw new functions.https.HttpsError(
      "invalid-argument",
      "displayName must be between 1 and 80 characters."
    );
  }
  return displayName;
}

function normalizePushToken(value) {
  const pushToken = normalizeName(value);
  if (!pushToken) return null;
  if (
    pushToken.length > 256 ||
    !/^(Expo|Exponent)PushToken\[[A-Za-z0-9_-]+\]$/.test(pushToken)
  ) {
    throw new functions.https.HttpsError("invalid-argument", "Invalid Expo push token.");
  }
  return pushToken;
}

function hasVerifiedEmail(context) {
  return context.auth?.token?.email_verified === true && Boolean(context.auth.token.email);
}

function requireVerifiedEmail(context, message = "A verified email account is required.") {
  if (!hasVerifiedEmail(context)) {
    throw new functions.https.HttpsError("permission-denied", message);
  }
}

function generateCode(length = 8) {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = crypto.randomBytes(length);
  let out = "";
  for (let i = 0; i < length; i += 1) {
    out += alphabet[bytes[i] % alphabet.length];
  }
  return out;
}

async function getMember(uid) {
  const snap = await db.collection("members").doc(uid).get();
  return snap.exists ? snap.data() : null;
}

async function getParentMembership(uid, requestedFamilyCode) {
  const member = await getMember(uid);
  const familyCode = normalizeName(requestedFamilyCode).toUpperCase();

  if (
    member?.role === "parent" &&
    (!familyCode || normalizeName(member.familyCode).toUpperCase() === familyCode)
  ) {
    return member;
  }

  // The family owner record is an independent server-written source of truth.
  // This supports older parent records without allowing the client to assert a role.
  if (familyCode) {
    const familySnap = await db.collection("families").doc(familyCode).get();
    const family = familySnap.exists ? familySnap.data() : null;
    if (family?.ownerUid === uid) {
      return {
        ...(member || {}),
        familyCode,
        role: "parent",
      };
    }
  }

  return null;
}

function normalizeKnownRole(role) {
  const normalizedRole = normalizeName(role).toLowerCase();
  return normalizedRole === "parent" || normalizedRole === "child"
    ? normalizedRole
    : null;
}

const repairMyMembershipHandler = async (_data, context) => {
  if (!context.auth) {
    throw new functions.https.HttpsError("unauthenticated", "Sign in required.");
  }

  const uid = context.auth.uid;
  const memberRef = db.collection("members").doc(uid);
  const publicMemberRef = db.collection("membersPublic").doc(uid);

  return db.runTransaction(async (tx) => {
    const memberSnap = await tx.get(memberRef);
    if (!memberSnap.exists) {
      throw new functions.https.HttpsError(
        "failed-precondition",
        "Your family membership could not be found."
      );
    }

    const member = memberSnap.data();
    const familyCode = normalizeName(member.familyCode).toUpperCase();
    if (!familyCode) {
      throw new functions.https.HttpsError(
        "failed-precondition",
        "Your family membership is missing a family code."
      );
    }

    const publicMemberSnap = await tx.get(publicMemberRef);
    const familySnap = await tx.get(db.collection("families").doc(familyCode));
    const publicMember = publicMemberSnap.exists ? publicMemberSnap.data() : null;
    const family = familySnap.exists ? familySnap.data() : null;

    let role = normalizeKnownRole(member.role) || normalizeKnownRole(publicMember?.role);
    if (!role && family?.ownerUid === uid) {
      role = "parent";
    }
    if (!role) {
      throw new functions.https.HttpsError(
        "permission-denied",
        "Your family role could not be verified."
      );
    }

    const emailName = normalizeName(context.auth.token.email).split("@")[0];
    const displayName =
      normalizeName(member.displayName) ||
      normalizeName(publicMember?.displayName) ||
      emailName ||
      (role === "parent" ? "Parent" : "Family Member");
    const repairedMember = {
      ...member,
      uid,
      displayName,
      familyCode,
      role,
    };

    tx.set(memberRef, repairedMember, { merge: true });
    tx.set(
      publicMemberRef,
      { displayName, familyCode, role },
      { merge: true }
    );

    return repairedMember;
  });
};

exports.repairMyMembership = functions.https.onCall(repairMyMembershipHandler);
exports.repairMyMembershipApi = publicOnCall(repairMyMembershipHandler);

const createFamilyHandler = async (data, context) => {
  if (!context.auth) {
    throw new functions.https.HttpsError("unauthenticated", "Sign in required.");
  }

  requireVerifiedEmail(context, "A verified parent email is required to create a family.");

  const displayName = normalizeDisplayName(data?.displayName);
  const pushToken = normalizePushToken(data?.pushToken);

  const uid = context.auth.uid;

  // Prevent creating multiple families for the same user.
  const existingMember = await getMember(uid);
  if (existingMember) {
    throw new functions.https.HttpsError("failed-precondition", "Member already exists.");
  }

  let familyCode = null;
  for (let i = 0; i < 5; i += 1) {
    const candidate = generateCode(8);
    const familyRef = db.collection("families").doc(candidate);

    try {
      await db.runTransaction(async (tx) => {
        const familySnap = await tx.get(familyRef);
        if (familySnap.exists) {
          throw new Error("code-exists");
        }

        const now = FieldValue.serverTimestamp();
        tx.set(familyRef, {
          familyCode: candidate,
          ownerUid: uid,
          createdAt: now,
        });

        const memberData = {
          uid,
          displayName,
          familyCode: candidate,
          role: "parent",
          points: 0,
        };
        tx.set(db.collection("members").doc(uid), memberData);
        tx.set(db.collection("memberPrivate").doc(uid), {
          familyCode: candidate,
          pushToken,
          updatedAt: now,
        });
        tx.set(db.collection("membersPublic").doc(uid), {
          displayName,
          role: "parent",
          familyCode: candidate,
        });
      });

      familyCode = candidate;
      break;
    } catch (err) {
      if (err && err.message === "code-exists") {
        continue;
      }
      throw new functions.https.HttpsError("internal", "Failed to create family.");
    }
  }

  if (!familyCode) {
    throw new functions.https.HttpsError("internal", "Unable to allocate family code.");
  }

  return { familyCode };
};

exports.createFamily = functions.https.onCall(createFamilyHandler);
exports.createFamilyApi = publicOnCall(createFamilyHandler);

const createInviteHandler = async (data, context) => {
  if (!context.auth) {
    throw new functions.https.HttpsError("unauthenticated", "Sign in required.");
  }

  const requestedFamilyCode = normalizeName(data?.familyCode).toUpperCase();
  const member = await getParentMembership(context.auth.uid, requestedFamilyCode);
  if (!member) {
    console.warn("Invite creation denied: parent membership not found", {
      uid: context.auth.uid,
      requestedFamilyCode: requestedFamilyCode || null,
    });
    throw new functions.https.HttpsError("permission-denied", "Parent access required.");
  }
  requireVerifiedEmail(context, "A verified parent email is required to create invites.");

  const role = data?.role === "parent" ? "parent" : "child";
  const ttlHours = Number.isFinite(data?.ttlHours) ? data.ttlHours : INVITE_TTL_HOURS_DEFAULT;
  const uses = Number.isFinite(data?.uses) ? data.uses : INVITE_USES_DEFAULT;
  if (ttlHours <= 0 || uses <= 0) {
    throw new functions.https.HttpsError("invalid-argument", "ttlHours and uses must be positive.");
  }

  let inviteCode = null;
  for (let i = 0; i < 5; i += 1) {
    const candidate = generateCode(7);
    const inviteRef = db.collection("invites").doc(candidate);
    try {
      await db.runTransaction(async (tx) => {
        const inviteSnap = await tx.get(inviteRef);
        if (inviteSnap.exists) {
          throw new Error("code-exists");
        }

        const expiresAt = Timestamp.fromDate(
          new Date(Date.now() + ttlHours * 60 * 60 * 1000)
        );

        tx.set(inviteRef, {
          code: candidate,
          familyCode: member.familyCode,
          role,
          usesRemaining: uses,
          createdBy: context.auth.uid,
          createdAt: FieldValue.serverTimestamp(),
          expiresAt,
        });
      });

      inviteCode = candidate;
      break;
    } catch (err) {
      if (err && err.message === "code-exists") {
        continue;
      }
      throw new functions.https.HttpsError("internal", "Failed to create invite.");
    }
  }

  if (!inviteCode) {
    throw new functions.https.HttpsError("internal", "Unable to allocate invite code.");
  }

  return { code: inviteCode };
};

exports.createInvite = functions.https.onCall(createInviteHandler);
exports.createInviteApi = publicOnCall(createInviteHandler);

const joinWithInviteHandler = async (data, context) => {
  if (!context.auth) {
    throw new functions.https.HttpsError("unauthenticated", "Sign in required.");
  }

  const displayName = normalizeDisplayName(data?.displayName);
  const code = normalizeName(data?.code).toUpperCase();
  if (!code) {
    throw new functions.https.HttpsError("invalid-argument", "code is required.");
  }
  const pushToken = normalizePushToken(data?.pushToken);

  const uid = context.auth.uid;
  const existingMember = await getMember(uid);
  if (existingMember) {
    throw new functions.https.HttpsError("failed-precondition", "Member already exists.");
  }

  const inviteRef = db.collection("invites").doc(code);

  const result = await db.runTransaction(async (tx) => {
    const inviteSnap = await tx.get(inviteRef);
    if (!inviteSnap.exists) {
      throw new functions.https.HttpsError("not-found", "Invite not found.");
    }

    const invite = inviteSnap.data();
    if (!invite || invite.usesRemaining <= 0) {
      throw new functions.https.HttpsError("failed-precondition", "Invite exhausted.");
    }
    if (invite.expiresAt && invite.expiresAt.toMillis() < Date.now()) {
      throw new functions.https.HttpsError("failed-precondition", "Invite expired.");
    }
    if (invite.role === "parent" && !hasVerifiedEmail(context)) {
      throw new functions.https.HttpsError(
        "permission-denied",
        "Parent invites require a verified email account."
      );
    }

    const memberData = {
      uid,
      displayName,
      familyCode: invite.familyCode,
      role: invite.role,
      points: 0,
    };

    tx.set(db.collection("members").doc(uid), memberData);
    tx.set(db.collection("memberPrivate").doc(uid), {
      familyCode: invite.familyCode,
      pushToken,
      updatedAt: FieldValue.serverTimestamp(),
    });
    tx.set(db.collection("membersPublic").doc(uid), {
      displayName,
      role: invite.role,
      familyCode: invite.familyCode,
    });

    if (invite.usesRemaining === 1) {
      tx.delete(inviteRef);
    } else {
      tx.update(inviteRef, { usesRemaining: invite.usesRemaining - 1 });
    }

    return { familyCode: invite.familyCode, role: invite.role };
  });

  return result;
};

exports.joinWithInvite = functions.https.onCall(joinWithInviteHandler);
exports.joinWithInviteApi = publicOnCall(joinWithInviteHandler);

const migrateFamilyPrivateDataHandler = async (_data, context) => {
  if (!context.auth) {
    throw new functions.https.HttpsError("unauthenticated", "Sign in required.");
  }

  const member = await getMember(context.auth.uid);
  if (!member || member.role !== "parent") {
    throw new functions.https.HttpsError("permission-denied", "Parent access required.");
  }

  const membersSnap = await db
    .collection("members")
    .where("familyCode", "==", member.familyCode)
    .get();

  let migrated = 0;
  const candidates = membersSnap.docs.filter((docSnap) => Boolean(docSnap.data()?.pushToken));
  const chunkSize = 200;

  for (let i = 0; i < candidates.length; i += chunkSize) {
    const batch = db.batch();
    const slice = candidates.slice(i, i + chunkSize);

    slice.forEach((docSnap) => {
      const memberData = docSnap.data();
      batch.set(
        db.collection("memberPrivate").doc(docSnap.id),
        {
          familyCode: member.familyCode,
          pushToken: memberData.pushToken,
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
      batch.update(docSnap.ref, { pushToken: FieldValue.delete() });
      migrated += 1;
    });

    await batch.commit();
  }

  return { migrated };
};

exports.migrateFamilyPrivateData = functions.https.onCall(migrateFamilyPrivateDataHandler);
exports.migrateFamilyPrivateDataApi = publicOnCall(migrateFamilyPrivateDataHandler);

const EXPO_PUSH_SEND_URL = "https://exp.host/--/api/v2/push/send";
const EXPO_PUSH_RECEIPTS_URL = "https://exp.host/--/api/v2/push/getReceipts";
const EXPO_TOKEN_PATTERN = /^(Expo|Exponent)PushToken\[[A-Za-z0-9_-]+\]$/;
const OPEN_CHORE_STATUSES = new Set(["pending", "in_progress", "redo"]);
const PUSH_RECEIPTS_COLLECTION = "pushDeliveryReceipts";
const PUSH_RECEIPT_RETENTION_MS = 24 * 60 * 60 * 1000;
const PUSH_RECEIPT_BATCH_SIZE = 400;

function pushProviderMessage(errorCode) {
  if (errorCode === "DeviceNotRegistered") {
    return "A recipient device must reopen Chore App to refresh notifications.";
  }
  if (
    errorCode === "InvalidCredentials" ||
    errorCode === "MismatchSenderId" ||
    errorCode === "DeveloperError"
  ) {
    return "The app's push credentials need to be repaired.";
  }
  if (errorCode === "UNAUTHORIZED") {
    return "Expo push security requires a valid server access token.";
  }
  return "The push provider rejected the notification.";
}

function expoRequestHeaders() {
  const headers = {
    Accept: "application/json",
    "Content-Type": "application/json",
  };
  const accessToken = normalizeName(process.env.EXPO_ACCESS_TOKEN);
  if (accessToken) {
    headers.Authorization = "Bearer " + accessToken;
  }
  return headers;
}

async function clearInvalidPushTokens(entries) {
  const byUid = new Map();
  entries.forEach((entry) => {
    if (entry?.memberUid && entry?.token) {
      byUid.set(entry.memberUid, entry.token);
    }
  });
  if (!byUid.size) return;

  const refs = Array.from(byUid.keys()).map((uid) => db.collection("memberPrivate").doc(uid));
  const snapshots = await db.getAll(...refs);
  const batch = db.batch();
  let changed = 0;

  snapshots.forEach((snapshot) => {
    const expectedToken = byUid.get(snapshot.id);
    if (snapshot.exists && snapshot.data()?.pushToken === expectedToken) {
      batch.update(snapshot.ref, {
        pushToken: FieldValue.delete(),
        updatedAt: FieldValue.serverTimestamp(),
      });
      changed += 1;
    }
  });

  if (changed) {
    await batch.commit();
  }
}

function pushTokenFingerprint(token) {
  return crypto.createHash("sha256").update(String(token)).digest("hex");
}

async function queueExpoPushReceipts(acceptedEntries, source) {
  if (!acceptedEntries.length) return 0;

  const now = Date.now();
  for (let offset = 0; offset < acceptedEntries.length; offset += PUSH_RECEIPT_BATCH_SIZE) {
    const batch = db.batch();
    acceptedEntries
      .slice(offset, offset + PUSH_RECEIPT_BATCH_SIZE)
      .forEach(({ receiptId, recipient }) => {
        batch.set(db.collection(PUSH_RECEIPTS_COLLECTION).doc(receiptId), {
          source,
          memberUid: recipient.memberUid,
          tokenFingerprint: pushTokenFingerprint(recipient.token),
          createdAt: Timestamp.fromMillis(now),
          expiresAt: Timestamp.fromMillis(now + PUSH_RECEIPT_RETENTION_MS),
        });
      });
    await batch.commit();
  }

  return acceptedEntries.length;
}

async function clearInvalidPushTokensByFingerprint(entries) {
  const byUid = new Map();
  entries.forEach((entry) => {
    if (entry?.memberUid && entry?.tokenFingerprint) {
      byUid.set(entry.memberUid, entry.tokenFingerprint);
    }
  });
  if (!byUid.size) return 0;

  const refs = Array.from(byUid.keys()).map((uid) => db.collection("memberPrivate").doc(uid));
  const snapshots = await db.getAll(...refs);
  const batch = db.batch();
  let changed = 0;

  snapshots.forEach((snapshot) => {
    const currentToken = snapshot.data()?.pushToken;
    if (
      snapshot.exists &&
      typeof currentToken === "string" &&
      pushTokenFingerprint(currentToken) === byUid.get(snapshot.id)
    ) {
      batch.update(snapshot.ref, {
        pushToken: FieldValue.delete(),
        updatedAt: FieldValue.serverTimestamp(),
      });
      changed += 1;
    }
  });

  if (changed) await batch.commit();
  return changed;
}

async function fetchExpoPushReceipts(receiptIds) {
  const response = await fetch(EXPO_PUSH_RECEIPTS_URL, {
    method: "POST",
    headers: expoRequestHeaders(),
    body: JSON.stringify({ ids: receiptIds }),
  });
  const responseText = await response.text();
  let payload = {};
  try {
    payload = responseText ? JSON.parse(responseText) : {};
  } catch (error) {
    console.error("[push-receipt] non-json response", {
      status: response.status,
      error: String(error),
    });
    throw new Error("Expo push receipt service returned invalid JSON.");
  }

  const requestError = Array.isArray(payload.errors) ? payload.errors[0] : null;
  if (!response.ok || requestError) {
    console.error("[push-receipt] request rejected", {
      status: response.status,
      errorCode: requestError?.code || "HTTP_" + response.status,
      message: requestError?.message || null,
    });
    throw new Error("Expo push receipt request failed.");
  }

  return payload.data && typeof payload.data === "object" ? payload.data : {};
}

async function verifyPendingExpoPushReceipts() {
  const snapshot = await db
    .collection(PUSH_RECEIPTS_COLLECTION)
    .orderBy("createdAt")
    .limit(PUSH_RECEIPT_BATCH_SIZE)
    .get();
  if (snapshot.empty) {
    console.log("[push-receipt] no pending receipts");
    return { checked: 0, pending: 0, failed: 0, clearedTokens: 0 };
  }

  const receipts = await fetchExpoPushReceipts(snapshot.docs.map((docSnap) => docSnap.id));
  const now = Date.now();
  const invalidEntries = [];
  const batch = db.batch();
  let changed = 0;
  let checked = 0;
  let pending = 0;
  let failed = 0;

  snapshot.docs.forEach((docSnap) => {
    const queued = docSnap.data();
    const receipt = receipts[docSnap.id];
    if (!receipt) {
      const expiresAtMs = queued.expiresAt?.toMillis ? queued.expiresAt.toMillis() : 0;
      if (expiresAtMs && expiresAtMs <= now) {
        console.error("[push-receipt] receipt expired before provider result", {
          source: queued.source,
        });
        batch.delete(docSnap.ref);
        changed += 1;
      } else {
        pending += 1;
      }
      return;
    }

    checked += 1;
    batch.delete(docSnap.ref);
    changed += 1;
    if (receipt.status !== "error") return;

    failed += 1;
    const errorCode = receipt.details?.error || "UNKNOWN";
    console.error("[push-receipt] delivery rejected", {
      source: queued.source,
      errorCode,
      message: receipt.message || null,
    });
    if (errorCode === "DeviceNotRegistered") {
      invalidEntries.push({
        memberUid: queued.memberUid,
        tokenFingerprint: queued.tokenFingerprint,
      });
    }
  });

  const clearedTokens = await clearInvalidPushTokensByFingerprint(invalidEntries);
  if (changed) await batch.commit();
  console.log("[push-receipt] batch checked", {
    queued: snapshot.size,
    checked,
    pending,
    failed,
    clearedTokens,
  });
  return { checked, pending, failed, clearedTokens };
}

async function sendExpoPushNotifications(entries, source) {
  const unique = new Map();
  entries.forEach((entry) => {
    if (
      entry &&
      typeof entry.token === "string" &&
      EXPO_TOKEN_PATTERN.test(entry.token) &&
      !unique.has(entry.token)
    ) {
      unique.set(entry.token, entry);
    }
  });
  const recipients = Array.from(unique.values());

  if (!recipients.length) {
    throw new functions.https.HttpsError(
      "failed-precondition",
      "No registered family device can receive this notification."
    );
  }

  console.log("[push] request", { source, recipients: recipients.length });
  const response = await fetch(EXPO_PUSH_SEND_URL, {
    method: "POST",
    headers: expoRequestHeaders(),
    body: JSON.stringify(
      recipients.map((entry) => ({
        to: entry.token,
        sound: "default",
        channelId: "default",
        title: entry.title,
        body: entry.body,
        data: entry.data || {},
      }))
    ),
  });

  const responseText = await response.text();
  let payload = {};
  try {
    payload = responseText ? JSON.parse(responseText) : {};
  } catch (error) {
    console.error("[push] non-json response", {
      source,
      status: response.status,
      error: String(error),
    });
    throw new functions.https.HttpsError(
      "unavailable",
      "Push notification service returned an invalid response."
    );
  }

  const requestError = Array.isArray(payload.errors) ? payload.errors[0] : null;
  if (!response.ok || requestError) {
    const errorCode = requestError?.code || "HTTP_" + response.status;
    console.error("[push] request rejected", {
      source,
      status: response.status,
      errorCode,
      message: requestError?.message || null,
    });
    throw new functions.https.HttpsError(
      "unavailable",
      pushProviderMessage(errorCode),
      { providerCode: errorCode }
    );
  }

  const tickets = Array.isArray(payload.data) ? payload.data : [payload.data].filter(Boolean);
  if (tickets.length !== recipients.length) {
    console.error("[push] ticket count mismatch", {
      source,
      recipients: recipients.length,
      tickets: tickets.length,
    });
    throw new functions.https.HttpsError(
      "unavailable",
      "Push notification service returned incomplete delivery tickets."
    );
  }

  const failedEntries = [];
  const acceptedEntries = [];
  const errorCodes = [];
  let accepted = 0;

  tickets.forEach((ticket, index) => {
    if (ticket?.status === "ok" && ticket.id) {
      accepted += 1;
      acceptedEntries.push({ receiptId: ticket.id, recipient: recipients[index] });
      return;
    }
    const errorCode = ticket?.details?.error || "UNKNOWN";
    errorCodes.push(errorCode);
    if (errorCode === "DeviceNotRegistered") {
      failedEntries.push(recipients[index]);
    }
  });

  await clearInvalidPushTokens(failedEntries);

  let queuedReceipts = 0;
  try {
    queuedReceipts = await queueExpoPushReceipts(acceptedEntries, source);
  } catch (error) {
    console.error("[push] receipt queue failed", {
      source,
      accepted: acceptedEntries.length,
      error: String(error),
    });
  }

  const failed = recipients.length - accepted;
  console.log("[push] tickets", {
    source,
    attempted: recipients.length,
    accepted,
    failed,
    errorCodes,
    queuedReceipts,
  });

  if (!accepted) {
    const errorCode = errorCodes[0] || "UNKNOWN";
    throw new functions.https.HttpsError(
      "unavailable",
      pushProviderMessage(errorCode),
      { providerCode: errorCode }
    );
  }

  return {
    attempted: recipients.length,
    accepted,
    failed,
    queuedReceipts,
    acceptedMemberUids: acceptedEntries.map(({ recipient }) => recipient.memberUid),
  };
}
function isInvalidFcmTokenError(errorCode) {
  return errorCode === "messaging/registration-token-not-registered" ||
    errorCode === "messaging/invalid-registration-token" ||
    errorCode === "messaging/invalid-argument";
}

async function clearInvalidFcmTokens(entries) {
  const byUid = new Map();
  entries.forEach((entry) => {
    if (entry?.memberUid && entry?.fcmToken) {
      byUid.set(entry.memberUid, entry.fcmToken);
    }
  });
  if (!byUid.size) return 0;

  const refs = Array.from(byUid.keys()).map((uid) =>
    db.collection("memberPrivate").doc(uid)
  );
  const snapshots = await db.getAll(...refs);
  const batch = db.batch();
  let changed = 0;

  snapshots.forEach((snapshot) => {
    if (snapshot.exists && snapshot.data()?.fcmToken === byUid.get(snapshot.id)) {
      batch.update(snapshot.ref, {
        fcmToken: FieldValue.delete(),
        updatedAt: FieldValue.serverTimestamp(),
      });
      changed += 1;
    }
  });

  if (changed) await batch.commit();
  return changed;
}

async function sendFcmPushNotifications(entries, source) {
  const unique = new Map();
  entries.forEach((entry) => {
    if (
      entry &&
      typeof entry.fcmToken === "string" &&
      entry.fcmToken &&
      !unique.has(entry.fcmToken)
    ) {
      unique.set(entry.fcmToken, entry);
    }
  });
  const recipients = Array.from(unique.values());
  if (!recipients.length) {
    return { attempted: 0, accepted: 0, failed: 0, failedEntries: [] };
  }

  console.log("[push-fcm] request", { source, recipients: recipients.length });
  const response = await messaging.sendEach(
    recipients.map((entry) => ({
      token: entry.fcmToken,
      notification: {
        title: entry.title,
        body: entry.body,
      },
      data: Object.fromEntries(
        Object.entries(entry.data || {}).map(([key, value]) => [key, String(value)])
      ),
      android: {
        priority: "high",
        notification: {
          channelId: "default",
          sound: "default",
        },
      },
    }))
  );

  const invalidEntries = [];
  const failedEntries = [];
  const errorCodes = [];
  response.responses.forEach((result, index) => {
    if (result.success) return;
    failedEntries.push(recipients[index]);
    const errorCode = result.error?.code || "UNKNOWN";
    errorCodes.push(errorCode);
    if (isInvalidFcmTokenError(errorCode)) {
      invalidEntries.push(recipients[index]);
    }
  });

  const clearedTokens = await clearInvalidFcmTokens(invalidEntries);
  console.log("[push-fcm] result", {
    source,
    attempted: recipients.length,
    accepted: response.successCount,
    failed: response.failureCount,
    errorCodes,
    clearedTokens,
  });

  return {
    attempted: recipients.length,
    accepted: response.successCount,
    failed: response.failureCount,
    failedEntries,
    providerCode: errorCodes[0] || null,
  };
}

async function sendPushNotifications(entries, source) {
  const fcmEntries = entries.filter((entry) => typeof entry.fcmToken === "string");
  const expoOnlyEntries = entries.filter(
    (entry) =>
      typeof entry.fcmToken !== "string" &&
      typeof entry.token === "string"
  );
  const fcmResult = await sendFcmPushNotifications(fcmEntries, source);
  const fallbackEntries = fcmResult.failedEntries.filter(
    (entry) => typeof entry.token === "string" && EXPO_TOKEN_PATTERN.test(entry.token)
  );
  const expoEntries = [...expoOnlyEntries, ...fallbackEntries];
  let expoResult = {
    attempted: 0,
    accepted: 0,
    failed: 0,
    queuedReceipts: 0,
    acceptedMemberUids: [],
  };
  if (expoEntries.length) {
    try {
      expoResult = await sendExpoPushNotifications(expoEntries, source);
    } catch (error) {
      if (!fcmResult.accepted) throw error;
      console.error("[push] Expo fallback failed after partial FCM delivery", {
        source,
        error: String(error),
      });
    }
  }

  if (!fcmResult.accepted && !expoResult.accepted) {
    throw new functions.https.HttpsError(
      fcmResult.attempted ? "unavailable" : "failed-precondition",
      fcmResult.attempted
        ? "Firebase could not deliver the notification."
        : "No registered family device can receive this notification.",
      fcmResult.attempted ? { providerCode: fcmResult.providerCode } : undefined
    );
  }

  const fallbackAccepted = new Set(expoResult.acceptedMemberUids);
  return {
    attempted: fcmResult.attempted + expoResult.attempted,
    accepted: fcmResult.accepted + expoResult.accepted,
    failed: fcmResult.failed - fcmResult.failedEntries.filter(
      (entry) => fallbackAccepted.has(entry.memberUid)
    ).length + expoOnlyEntries.length - expoOnlyEntries.filter(
      (entry) => fallbackAccepted.has(entry.memberUid)
    ).length,
    queuedReceipts: expoResult.queuedReceipts,
  };
}

async function loadPushRecipients(memberDocs) {
  if (!memberDocs.length) return [];
  const privateRefs = memberDocs.map((memberDoc) =>
    db.collection("memberPrivate").doc(memberDoc.id)
  );
  const privateDocs = await db.getAll(...privateRefs);

  return memberDocs
    .map((memberDoc, index) => ({
      memberUid: memberDoc.id,
      displayName: normalizeName(memberDoc.data()?.displayName),
      token: privateDocs[index].data()?.pushToken,
      fcmToken: privateDocs[index].data()?.fcmToken,
    }))
    .filter((entry) =>
      typeof entry.fcmToken === "string" ||
      (typeof entry.token === "string" && EXPO_TOKEN_PATTERN.test(entry.token))
    );
}

async function getFamilyMemberDocs(familyCode, role) {
  const snapshot = await db
    .collection("members")
    .where("familyCode", "==", familyCode)
    .where("role", "==", role)
    .get();
  return snapshot.docs;
}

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

async function requireParentChore(uid, choreId) {
  const [parent, choreSnap] = await Promise.all([
    getParentMembership(uid),
    db.collection("chores").doc(choreId).get(),
  ]);
  if (!parent || parent.role !== "parent") {
    throw new functions.https.HttpsError("permission-denied", "Parent access required.");
  }
  if (!choreSnap.exists) {
    throw new functions.https.HttpsError("not-found", "Chore not found.");
  }
  const chore = choreSnap.data();
  if (chore.familyCode !== parent.familyCode) {
    throw new functions.https.HttpsError("permission-denied", "Chore belongs to another family.");
  }
  return { parent, chore, choreId };
}

function childDocsForChore(chore, childDocs) {
  if (chore.isBounty === true && !chore.assignedToUid) return childDocs;

  const recipientUid = chore.assignedToUid || chore.completedByUid;
  if (recipientUid) {
    const match = childDocs.find((memberDoc) => memberDoc.id === recipientUid);
    return match ? [match] : [];
  }

  const assignedName = normalizeName(chore.assignedTo || chore.completedBy).toLowerCase();
  if (!assignedName || assignedName === "anyone") return [];
  const match = childDocs.find(
    (memberDoc) => normalizeName(memberDoc.data()?.displayName).toLowerCase() === assignedName
  );
  return match ? [match] : [];
}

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

// ---- Extra chores ---------------------------------------------------------
// A kid asks for credit for a chore nobody assigned. Kids can't create chores
// through the rules, so this callable makes the chore: it reads points from the
// template (never from the kid), enforces the per-kid switch and daily limit,
// and files it as "submitted" so a parent approves or declines it.

async function requireChildMember(uid) {
  const member = await getMember(uid);
  if (!member || member.role !== "child" || !member.familyCode) {
    throw new functions.https.HttpsError("permission-denied", "Only kids can turn in extra chores.");
  }
  return member;
}

async function loadExtraChoreSettings(familyCode) {
  const familySnap = await db.collection("families").doc(familyCode).get();
  return normalizeExtraChoreSettings(familySnap.exists ? familySnap.data()?.extraChores : null);
}

// The daily limit's "day" must not come from the kid's phone, or switching
// time zones would reset it. Use the time zone a parent's schedules were saved
// with (set from the parent's phone), else the app default.
function familyTimeZoneFromTemplates(templateDocs) {
  for (const docSnap of templateDocs) {
    const zone = resolveTimeZone(docSnap.data()?.schedule?.timezone, null);
    if (zone) return zone;
  }
  return DEFAULT_TIMEZONE;
}

function extrasTodayQuery(familyCode, uid, dayKey) {
  return db
    .collection("chores")
    .where("familyCode", "==", familyCode)
    .where("assignedToUid", "==", uid)
    .where("extraDateKey", "==", dayKey);
}

const getExtraChoreOptionsHandler = async (data, context) => {
  if (!context.auth) {
    throw new functions.https.HttpsError("unauthenticated", "Sign in required.");
  }
  const member = await requireChildMember(context.auth.uid);
  const settings = await loadExtraChoreSettings(member.familyCode);
  const allowed = !settings.disabledUids.includes(context.auth.uid);
  const templatesSnap = await db.collection("choreTemplates").where("familyCode", "==", member.familyCode).get();
  const dayKey = templateDateKey(new Date(), familyTimeZoneFromTemplates(templatesSnap.docs));
  const todaySnap = await extrasTodayQuery(member.familyCode, context.auth.uid, dayKey).get();

  return {
    allowed,
    dailyLimit: settings.dailyLimit,
    usedToday: todaySnap.size,
    options: allowed
      ? buildExtraChoreOptions(templatesSnap.docs.map((docSnap) => ({ id: docSnap.id, ...docSnap.data() })))
      : [],
  };
};

const submitExtraChoreHandler = async (data, context) => {
  if (!context.auth) {
    throw new functions.https.HttpsError("unauthenticated", "Sign in required.");
  }
  const uid = context.auth.uid;
  const member = await requireChildMember(uid);

  let request;
  try {
    request = parseExtraChoreRequest(data);
  } catch (error) {
    throw new functions.https.HttpsError("invalid-argument", error.message);
  }

  const settings = await loadExtraChoreSettings(member.familyCode);
  if (settings.disabledUids.includes(uid)) {
    throw new functions.https.HttpsError("permission-denied", "Extra chores are turned off for you.");
  }

  let title = request.title;
  let points = 0;
  let templateId = null;
  if (request.templateId) {
    const templateSnap = await db.collection("choreTemplates").doc(request.templateId).get();
    const template = templateSnap.exists ? templateSnap.data() : null;
    if (!template || template.familyCode !== member.familyCode) {
      throw new functions.https.HttpsError("not-found", "That chore isn't in your family's list anymore.");
    }
    title = normalizeName(template.title).slice(0, 120);
    points = Math.max(0, Math.round(Number(template.points) || 0));
    templateId = templateSnap.id;
  }

  const familyTemplatesSnap = await db
    .collection("choreTemplates")
    .where("familyCode", "==", member.familyCode)
    .limit(50)
    .get();
  const dayKey = templateDateKey(new Date(), familyTimeZoneFromTemplates(familyTemplatesSnap.docs));
  const choreRef = db.collection("chores").doc();

  // The count and the write share a transaction so two quick taps can't both
  // squeeze past the daily limit.
  await db.runTransaction(async (transaction) => {
    const todaySnap = await transaction.get(extrasTodayQuery(member.familyCode, uid, dayKey));
    if (todaySnap.size >= settings.dailyLimit) {
      throw new functions.https.HttpsError(
        "resource-exhausted",
        `You've turned in ${settings.dailyLimit} extra ${settings.dailyLimit === 1 ? "chore" : "chores"} today. Try again tomorrow!`
      );
    }
    transaction.set(choreRef, {
      title,
      description: request.note || "",
      familyCode: member.familyCode,
      assignedTo: member.displayName,
      assignedToUid: uid,
      isBounty: false,
      required: false,
      isExtra: true,
      extraSource: templateId ? "template" : "custom",
      extraTemplateId: templateId,
      extraDateKey: dayKey,
      status: "submitted",
      points,
      photoUrls: [],
      steps: [],
      repeat: "none",
      dueAt: null,
      templateId: null,
      scheduledDate: null,
      completedBy: member.displayName,
      completedByUid: uid,
      completedAt: FieldValue.serverTimestamp(),
      createdAt: FieldValue.serverTimestamp(),
      createdByUid: uid,
      archived: false,
      archivedAt: null,
    });
  });

  return { choreId: choreRef.id, title, points, needsPoints: !templateId };
};

exports.getExtraChoreOptions = functions.https.onCall(getExtraChoreOptionsHandler);
exports.getExtraChoreOptionsApi = publicOnCall(getExtraChoreOptionsHandler);
exports.submitExtraChore = functions.https.onCall(submitExtraChoreHandler);
exports.submitExtraChoreApi = publicOnCall(submitExtraChoreHandler);

exports.notifyChoreSubmitted = functions.https.onCall(notifyChoreSubmittedHandler);
exports.notifyChoreSubmittedApi = publicOnCall(notifyChoreSubmittedHandler);
exports.notifyChoreDecision = functions.https.onCall(notifyChoreDecisionHandler);
exports.notifyChoreDecisionApi = publicOnCall(notifyChoreDecisionHandler);
exports.notifyChoreAssigned = functions.https.onCall(notifyChoreAssignedHandler);
exports.notifyChoreAssignedApi = publicOnCall(notifyChoreAssignedHandler);
exports.sendChoreReminders = functions.https.onCall(sendChoreRemindersHandler);
exports.sendChoreRemindersApi = publicOnCall(sendChoreRemindersHandler);

// ---- Reward request notifications ----------------------------------------
// Firestore triggers so every client (app and parent web portal) gets these
// without having to call a notify function. Failures are logged, never thrown,
// so a family without registered devices does not cause retries.

async function sendPushNotificationsSafely(entries, source, context = {}) {
  if (!entries.length) {
    console.info("[push] no registered devices", { source, ...context });
    return null;
  }
  try {
    return await sendPushNotifications(entries, source);
  } catch (error) {
    console.error("[push] notification failed", { source, ...context, error: String(error) });
    return null;
  }
}

exports.notifyRewardRequested = functions.firestore
  .document("redemptions/{redemptionId}")
  .onCreate(async (snapshot, context) => {
    const redemption = snapshot.data() || {};
    if (redemption.status !== "pending" || !redemption.familyCode) return null;

    const parentDocs = await getFamilyMemberDocs(redemption.familyCode, "parent");
    const requesterName = normalizeName(redemption.requesterName) || "Your kid";
    const rewardTitle = normalizeName(redemption.rewardTitle) || "a reward";
    const points = Math.abs(Number(redemption.points) || 0);
    const recipients = (await loadPushRecipients(parentDocs)).map((recipient) => ({
      ...recipient,
      title: "Reward Requested 🎁",
      body: requesterName + " wants " + rewardTitle + " for " + points + " points. Tap to review.",
      data: { type: "reward-requested", redemptionId: context.params.redemptionId },
    }));

    return sendPushNotificationsSafely(recipients, "reward-requested", {
      redemptionId: context.params.redemptionId,
    });
  });

exports.notifyRewardDecision = functions.firestore
  .document("redemptions/{redemptionId}")
  .onUpdate(async (change, context) => {
    const before = change.before.data() || {};
    const after = change.after.data() || {};
    if (before.status !== "pending") return null;
    if (after.status !== "approved" && after.status !== "denied") return null;
    if (!after.requesterUid) return null;

    const memberSnap = await db.collection("members").doc(after.requesterUid).get();
    if (!memberSnap.exists || memberSnap.data()?.familyCode !== after.familyCode) return null;

    const isApproved = after.status === "approved";
    const rewardTitle = normalizeName(after.rewardTitle) || "your reward";
    const points = Math.abs(Number(after.points) || 0);
    const recipients = (await loadPushRecipients([memberSnap])).map((recipient) => ({
      ...recipient,
      title: isApproved ? "Reward Approved! 🎉" : "Reward Request Declined",
      body: isApproved
        ? rewardTitle + " is yours! " + points + " points were spent."
        : rewardTitle + " wasn't approved this time. Your points are still yours.",
      data: {
        type: isApproved ? "reward-approved" : "reward-denied",
        redemptionId: context.params.redemptionId,
      },
    }));

    return sendPushNotificationsSafely(recipients, isApproved ? "reward-approved" : "reward-denied", {
      redemptionId: context.params.redemptionId,
    });
  });

// ---- Scheduled chore notifications ---------------------------------------
// Chores made by a schedule (choreTemplates) or by a repeating chore rolling
// over get an `assignNotifyAt` time. Templates are created up to 30 hours
// ahead and repeats roll at midnight, so instead of pinging kids at odd hours
// we notify at 7 AM family time (or at the due time, if that is earlier).
// The field is removed once the notification is handled.

const SCHEDULED_CHORE_NOTIFY_HOUR = 7;

function morningOf(date, timeZone) {
  const tz = timeZone || DEFAULT_TIMEZONE;
  const parts = getTimeZoneParts(date, tz);
  return zonedDateTimeToDate(parts.year, parts.month, parts.day, SCHEDULED_CHORE_NOTIFY_HOUR, 0, tz);
}

function scheduledChoreNotifyAt(dayDate, dueAt, timeZone) {
  const morning = morningOf(dayDate, timeZone);
  if (dueAt instanceof Date && !Number.isNaN(dueAt.getTime()) && dueAt.getTime() < morning.getTime()) {
    return dueAt;
  }
  return morning;
}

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

exports.verifyPushDeliveryReceipts = functions.pubsub
  .schedule("every 5 minutes")
  .onRun(verifyPendingExpoPushReceipts);

exports.rollDailyChores = functions.pubsub
  .schedule("0 0 * * *")
  .timeZone(DEFAULT_TIMEZONE)
  .onRun(async () => {
    return rollRepeatingChores("daily", (dueAt) => {
      if (!(dueAt instanceof Date) || Number.isNaN(dueAt.getTime())) return null;
      const next = new Date(dueAt.getTime());
      next.setDate(next.getDate() + 1);
      return Timestamp.fromDate(next);
    });
  });

exports.rollWeeklyChores = functions.pubsub
  .schedule("0 0 * * 0")
  .timeZone(DEFAULT_TIMEZONE)
  .onRun(async () => {
    return rollRepeatingChores("weekly", (dueAt) => {
      if (!(dueAt instanceof Date) || Number.isNaN(dueAt.getTime())) return null;
      const next = new Date(dueAt.getTime());
      next.setDate(next.getDate() + 7);
      return Timestamp.fromDate(next);
    });
  });

exports.rollMonthlyChores = functions.pubsub
  .schedule("0 0 1 * *")
  .timeZone(DEFAULT_TIMEZONE)
  .onRun(async () => {
    return rollRepeatingChores("monthly", (dueAt) => {
      if (!(dueAt instanceof Date) || Number.isNaN(dueAt.getTime())) return null;
      const next = new Date(dueAt.getTime());
      next.setMonth(next.getMonth() + 1);
      return Timestamp.fromDate(next);
    });
  });

exports.materializeChoreTemplates = functions.pubsub
  .schedule("every 30 minutes")
  .timeZone(DEFAULT_TIMEZONE)
  .onRun(async () => materializeActiveChoreTemplates());

// Archive approved one-off chores once they are a couple of days old so the
// apps stop loading every chore ever approved. Points history lives in
// pointsLogs and is untouched; archived chores remain in Firestore.
const APPROVED_CHORE_ARCHIVE_AFTER_DAYS = 2;

// Declined extra chores stay on the kid's Today list for the rest of the day
// ("Not this time"), then get archived like approved ones.
async function archiveDeclinedExtraChores() {
  const cutoffMillis = Date.now() - APPROVED_CHORE_ARCHIVE_AFTER_DAYS * 24 * 60 * 60 * 1000;
  const snap = await db
    .collection("chores")
    .where("status", "==", "declined")
    .where("archivedAt", "==", null)
    .get();

  const stale = snap.docs.filter((docSnap) => {
    const declinedAt = docSnap.data()?.declinedAt;
    const declinedMillis = declinedAt?.toMillis ? declinedAt.toMillis() : null;
    return declinedMillis === null || declinedMillis < cutoffMillis;
  });

  const chunkSize = 400;
  for (let i = 0; i < stale.length; i += chunkSize) {
    const batch = db.batch();
    stale.slice(i, i + chunkSize).forEach((docSnap) => {
      batch.update(docSnap.ref, { archivedAt: FieldValue.serverTimestamp(), archived: true });
    });
    await batch.commit();
  }

  console.log(`Archived ${stale.length} declined extra chores.`);
  return null;
}

async function archiveApprovedOneOffChores() {
  const cutoffMillis = Date.now() - APPROVED_CHORE_ARCHIVE_AFTER_DAYS * 24 * 60 * 60 * 1000;
  const snap = await db
    .collection("chores")
    .where("status", "==", "approved")
    .where("archivedAt", "==", null)
    .get();

  const stale = snap.docs.filter((docSnap) => {
    const data = docSnap.data() || {};
    const repeat = data.repeat || "none";
    // Repeating chores are archived by rollRepeatingChores when they roll over.
    if (repeat !== "none") return false;
    const completedAt = data.completedAt?.toMillis ? data.completedAt.toMillis() : null;
    // Approved with no completion time: treat as stale.
    return completedAt === null || completedAt < cutoffMillis;
  });

  const chunkSize = 400;
  for (let i = 0; i < stale.length; i += chunkSize) {
    const batch = db.batch();
    stale.slice(i, i + chunkSize).forEach((docSnap) => {
      batch.update(docSnap.ref, { archivedAt: FieldValue.serverTimestamp(), archived: true });
    });
    await batch.commit();
  }

  console.log(`Archived ${stale.length} approved one-off chores.`);
  return null;
}

// Missed chores stay visible to parents for a week ("Missed this week"), then
// are archived like approved ones so the apps stop loading them.
const MISSED_CHORE_ARCHIVE_AFTER_DAYS = 8;

async function archiveOldMissedChores() {
  const cutoffMillis = Date.now() - MISSED_CHORE_ARCHIVE_AFTER_DAYS * 24 * 60 * 60 * 1000;
  const snap = await db
    .collection("chores")
    .where("status", "==", "missed")
    .where("archivedAt", "==", null)
    .get();

  const stale = snap.docs.filter((docSnap) => {
    const missedAt = docSnap.data()?.missedAt;
    const missedMillis = missedAt?.toMillis ? missedAt.toMillis() : null;
    return missedMillis === null || missedMillis < cutoffMillis;
  });

  const chunkSize = 400;
  for (let i = 0; i < stale.length; i += chunkSize) {
    const batch = db.batch();
    stale.slice(i, i + chunkSize).forEach((docSnap) => {
      batch.update(docSnap.ref, { archivedAt: FieldValue.serverTimestamp(), archived: true });
    });
    await batch.commit();
  }

  console.log(`Archived ${stale.length} missed chores.`);
  return null;
}

exports.archiveApprovedChores = functions.pubsub
  .schedule("30 0 * * *")
  .timeZone(DEFAULT_TIMEZONE)
  .onRun(async () => {
    await archiveApprovedOneOffChores();
    await archiveOldMissedChores();
    await archiveDeclinedExtraChores();
    return null;
  });

// Recreates missing "chore_approved" points logs for the caller's own family.
// Always scoped to the caller's family; any familyCode in the request is ignored.
exports.backfillApprovalLogs = functions.https.onCall(async (data, context) => {
  if (!context.auth) {
    throw new functions.https.HttpsError("unauthenticated", "Sign in required.");
  }

  const member = await getMember(context.auth.uid);
  if (!member || member.role !== "parent" || !member.familyCode) {
    throw new functions.https.HttpsError("permission-denied", "Parent access required.");
  }

  const targetFamilyCode = member.familyCode;

  const approvedSnap = await db.collection("chores")
    .where("familyCode", "==", targetFamilyCode)
    .where("status", "==", "approved")
    .get();

  if (approvedSnap.empty) {
    return { scanned: 0, created: 0, skipped: 0 };
  }

  const memberSnap = await db.collection("members")
    .where("familyCode", "==", targetFamilyCode)
    .get();

  const memberByUid = new Map();
  const memberByName = new Map();
  memberSnap.docs.forEach((doc) => {
    const data = doc.data() || {};
    memberByUid.set(doc.id, { uid: doc.id, ...data });
    if (data.displayName) {
      memberByName.set(data.displayName, { uid: doc.id, ...data });
    }
  });

  const logsSnap = await db.collection("pointsLogs")
    .where("familyCode", "==", targetFamilyCode)
    .get();

  const existingChoreIds = new Set();
  logsSnap.docs.forEach((doc) => {
    const data = doc.data() || {};
    if (data.source === "chore_approved" && data.choreId) {
      existingChoreIds.add(data.choreId);
    }
  });

  let scanned = 0;
  let created = 0;
  let skipped = 0;

  const docs = approvedSnap.docs;
  const chunkSize = 400;

  for (let i = 0; i < docs.length; i += chunkSize) {
    const batch = db.batch();
    let batchWrites = 0;
    const slice = docs.slice(i, i + chunkSize);

    slice.forEach((docSnap) => {
      scanned += 1;
      const data = docSnap.data() || {};
      if (existingChoreIds.has(docSnap.id)) {
        skipped += 1;
        return;
      }

      const recipientUid = data.completedByUid || data.assignedToUid ||
        memberByName.get(data.completedBy || data.assignedTo)?.uid;
      const memberRecord = recipientUid ? memberByUid.get(recipientUid) : null;
      if (!recipientUid || !memberRecord) {
        skipped += 1;
        return;
      }

      // Same id the app uses on approval, so a rerun can never duplicate a log.
      const logRef = db.collection("pointsLogs").doc(`chore_approved_${docSnap.id}`);
      batch.set(logRef, {
        familyCode: targetFamilyCode,
        memberUid: recipientUid,
        memberName: memberRecord.displayName || data.assignedTo || "Unknown",
        pointsDelta: Number(data.points) || 0,
        note: `Chore approved: ${data.title || "Untitled"}`,
        createdAt: data.completedAt || FieldValue.serverTimestamp(),
        createdByUid: null,
        createdByName: "System",
        source: "chore_approved",
        choreId: docSnap.id,
      });

      existingChoreIds.add(docSnap.id);
      created += 1;
      batchWrites += 1;
    });

    if (batchWrites > 0) {
      await batch.commit();
    }
  }

  return { scanned, created, skipped };
});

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

exports.removeFamilyMember = functions.https.onCall(removeFamilyMemberHandler);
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
