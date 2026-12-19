const functions = require("firebase-functions/v1");
const { FieldValue } = require("firebase-admin/firestore");
const { buildExtraChoreOptions, normalizeExtraChoreSettings, parseExtraChoreRequest, resolveTimeZone } = require("./extraChores");
const { db, publicOnCall } = require("./core");
const { normalizeName, requireChildMember } = require("./members");
const { DEFAULT_TIMEZONE, templateDateKey } = require("./time");

// ---- Extra chores ---------------------------------------------------------
// A kid asks for credit for a chore nobody assigned. Kids can't create chores
// through the rules, so this callable makes the chore: it reads points from the
// template (never from the kid), enforces the per-kid switch and daily limit,
// and files it as "submitted" so a parent approves or declines it.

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

exports.getExtraChoreOptionsApi = publicOnCall(getExtraChoreOptionsHandler);
exports.submitExtraChoreApi = publicOnCall(submitExtraChoreHandler);
