const functions = require("firebase-functions/v1");
const { FieldValue } = require("firebase-admin/firestore");
const { db } = require("./core");
const { DEFAULT_TIMEZONE } = require("./time");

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
