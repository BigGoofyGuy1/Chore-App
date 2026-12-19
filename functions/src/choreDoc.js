const { FieldValue, Timestamp } = require("firebase-admin/firestore");

// Older chores stored finished steps with a "✓ " prefix; new chores start unticked.
function normalizeSteps(steps) {
  if (!Array.isArray(steps)) return [];
  return steps.map((s) => {
    const text = String(s);
    return text.startsWith("✓ ") ? text.slice(2) : text;
  });
}

/**
 * The one place the server spells out a new chore record. The app's copy is
 * src/utils/choreDoc.ts; keep the two field lists the same. `extra` adds or
 * overrides fields (an extra chore starts as "submitted", for example).
 */
function newChoreDoc(fields, extra = {}) {
  const dueAt = fields.dueAt instanceof Date ? Timestamp.fromDate(fields.dueAt) : null;
  return {
    title: fields.title || "",
    description: fields.description || "",
    points: Number(fields.points) || 0,
    assignedTo: fields.assignedTo || "",
    assignedToUid: fields.assignedToUid || null,
    familyCode: fields.familyCode,
    status: "pending",
    createdAt: FieldValue.serverTimestamp(),
    repeat: "none",
    dueAt,
    steps: normalizeSteps(fields.steps),
    photoUrls: [],
    completedBy: null,
    completedByUid: null,
    completedAt: null,
    feedback: null,
    archived: false,
    archivedAt: null,
    isBounty: fields.isBounty === true,
    required: fields.isBounty !== true,
    templateId: fields.templateId || null,
    scheduledDate: fields.scheduledDate || null,
    ...extra,
  };
}

module.exports = { newChoreDoc, normalizeSteps };
