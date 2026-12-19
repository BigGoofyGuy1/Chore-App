const functions = require("firebase-functions/v1");
const { FieldValue, Timestamp } = require("firebase-admin/firestore");
const { MISSABLE_STATUSES, findMissedScheduleCopies } = require("./missedChores");
const { db } = require("./core");
const { DEFAULT_TIMEZONE, nextTemplateDueAt, scheduledChoreNotifyAt, templateDateKey } = require("./time");

const TEMPLATE_LOOKAHEAD_HOURS = 30;

function normalizeSteps(steps) {
  if (!Array.isArray(steps)) return [];
  return steps.map((s) => {
    const text = String(s);
    return text.startsWith("✓ ") ? text.slice(2) : text;
  });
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

exports.materializeChoreTemplates = functions.pubsub
  .schedule("every 30 minutes")
  .timeZone(DEFAULT_TIMEZONE)
  .onRun(async () => materializeActiveChoreTemplates());
