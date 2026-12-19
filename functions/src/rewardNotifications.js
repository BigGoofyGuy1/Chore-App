const functions = require("firebase-functions/v1");
const { db } = require("./core");
const { getFamilyMemberDocs, normalizeName } = require("./members");
const { loadPushRecipients, sendPushNotificationsSafely } = require("./push/send");

// ---- Reward request notifications ----------------------------------------
// Firestore triggers so every client (app and parent web portal) gets these
// without having to call a notify function. Failures are logged, never thrown,
// so a family without registered devices does not cause retries.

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
