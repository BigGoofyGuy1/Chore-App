const functions = require("firebase-functions/v1");
const crypto = require("crypto");
const { db } = require("./core");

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

async function getFamilyMemberDocs(familyCode, role) {
  const snapshot = await db
    .collection("members")
    .where("familyCode", "==", familyCode)
    .where("role", "==", role)
    .get();
  return snapshot.docs;
}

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

async function requireChildMember(uid) {
  const member = await getMember(uid);
  if (!member || member.role !== "child" || !member.familyCode) {
    throw new functions.https.HttpsError("permission-denied", "Only kids can turn in extra chores.");
  }
  return member;
}

Object.assign(module.exports, { childDocsForChore, generateCode, getFamilyMemberDocs, getMember, getParentMembership, hasVerifiedEmail, normalizeDisplayName, normalizeKnownRole, normalizeName, normalizePushToken, requireChildMember, requireParentChore, requireVerifiedEmail });
