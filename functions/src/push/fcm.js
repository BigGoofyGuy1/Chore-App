const { FieldValue } = require("firebase-admin/firestore");
const { db, messaging } = require("../core");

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

Object.assign(module.exports, { sendFcmPushNotifications });
