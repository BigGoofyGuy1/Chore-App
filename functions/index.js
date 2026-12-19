// Cloud Functions entry point. Each file under src/ owns one area of the app;
// this file only lists what gets deployed.
const family = require("./src/family");
const removeMember = require("./src/removeMember");
const choreNotifications = require("./src/choreNotifications");
const rewardNotifications = require("./src/rewardNotifications");
const extraChores = require("./src/extraChoresApi");
const schedules = require("./src/schedules");
const maintenance = require("./src/maintenance");
const expoPush = require("./src/push/expo");

// Family setup (all called from the app)
exports.createFamilyApi = family.createFamilyApi;
exports.createInviteApi = family.createInviteApi;
exports.joinWithInviteApi = family.joinWithInviteApi;
exports.repairMyMembershipApi = family.repairMyMembershipApi;
exports.removeFamilyMemberApi = removeMember.removeFamilyMemberApi;
exports.releaseSharedPushTokens = removeMember.releaseSharedPushTokens;

// Chore and reward notifications
exports.notifyChoreSubmittedApi = choreNotifications.notifyChoreSubmittedApi;
exports.notifyChoreDecisionApi = choreNotifications.notifyChoreDecisionApi;
exports.notifyChoreAssignedApi = choreNotifications.notifyChoreAssignedApi;
exports.sendChoreRemindersApi = choreNotifications.sendChoreRemindersApi;
exports.sendScheduledChoreNotifications = choreNotifications.sendScheduledChoreNotifications;
exports.notifyRewardRequested = rewardNotifications.notifyRewardRequested;
exports.notifyRewardDecision = rewardNotifications.notifyRewardDecision;
exports.verifyPushDeliveryReceipts = expoPush.verifyPushDeliveryReceipts;

// Extra chores (kids turning in unassigned chores)
exports.getExtraChoreOptionsApi = extraChores.getExtraChoreOptionsApi;
exports.submitExtraChoreApi = extraChores.submitExtraChoreApi;

// Repeating schedules and nightly cleanup
exports.materializeChoreTemplates = schedules.materializeChoreTemplates;
exports.archiveApprovedChores = maintenance.archiveApprovedChores;
