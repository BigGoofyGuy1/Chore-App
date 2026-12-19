const functions = require("firebase-functions/v1");
const { FieldValue, Timestamp } = require("firebase-admin/firestore");
const crypto = require("crypto");
const { db } = require("../core");
const { normalizeName } = require("../members");

const EXPO_PUSH_SEND_URL = "https://exp.host/--/api/v2/push/send";
const EXPO_PUSH_RECEIPTS_URL = "https://exp.host/--/api/v2/push/getReceipts";
const EXPO_TOKEN_PATTERN = /^(Expo|Exponent)PushToken\[[A-Za-z0-9_-]+\]$/;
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

exports.verifyPushDeliveryReceipts = functions.pubsub
  .schedule("every 5 minutes")
  .onRun(verifyPendingExpoPushReceipts);

Object.assign(module.exports, { EXPO_TOKEN_PATTERN, sendExpoPushNotifications });
