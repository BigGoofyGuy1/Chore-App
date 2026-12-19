const functions = require("firebase-functions/v1");
const { db } = require("../core");
const { normalizeName } = require("../members");
const { EXPO_TOKEN_PATTERN, sendExpoPushNotifications } = require("./expo");
const { sendFcmPushNotifications } = require("./fcm");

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

// Sends without throwing: failures are logged so triggers never retry over a missing device.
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

Object.assign(module.exports, { loadPushRecipients, sendPushNotifications, sendPushNotificationsSafely });
