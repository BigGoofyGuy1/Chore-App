// "Extra" chores: a kid did something nobody assigned (took the trash out
// unprompted) and asks for credit. The kid picks one of the family's saved
// chore templates or types a name; a parent approves it (and sets the points
// for a typed-in one) before any points move.
//
// Pure helpers live here so they can be unit tested without Firestore.

const DEFAULT_EXTRA_DAILY_LIMIT = 3;
const MAX_EXTRA_DAILY_LIMIT = 10;
const MAX_EXTRA_TITLE_LENGTH = 60;
const MAX_EXTRA_NOTE_LENGTH = 200;
const MAX_EXTRA_OPTIONS = 40;

/** Family-level settings for extras, with defaults filled in. */
function normalizeExtraChoreSettings(raw) {
  const limit = Math.round(Number(raw?.dailyLimit));
  const dailyLimit = Number.isFinite(limit) && limit >= 1
    ? Math.min(limit, MAX_EXTRA_DAILY_LIMIT)
    : DEFAULT_EXTRA_DAILY_LIMIT;
  const disabledUids = Array.isArray(raw?.disabledUids)
    ? raw.disabledUids.filter((uid) => typeof uid === "string" && uid)
    : [];
  return { dailyLimit, disabledUids };
}

function extrasAllowedFor(settings, uid) {
  return !normalizeExtraChoreSettings(settings).disabledUids.includes(uid);
}

function cleanText(value, maxLength) {
  return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, maxLength);
}

/**
 * The saved chores a kid can pick from: one entry per chore name, taken from
 * the family's templates (schedules and one-time templates alike).
 * @param {Array<{id: string, title?: string, points?: number}>} templates
 */
function buildExtraChoreOptions(templates) {
  const byTitle = new Map();
  (templates || []).forEach((template) => {
    const title = cleanText(template?.title, 120);
    if (!title || !template?.id) return;
    const key = title.toLowerCase();
    if (byTitle.has(key)) return;
    const points = Math.max(0, Math.round(Number(template.points) || 0));
    byTitle.set(key, { templateId: template.id, title, points });
  });
  return Array.from(byTitle.values())
    .sort((left, right) => left.title.localeCompare(right.title, "en"))
    .slice(0, MAX_EXTRA_OPTIONS);
}

/**
 * Checks what the kid sent. Returns either { templateId } or { title } plus
 * an optional note, or throws a message string the caller turns into an error.
 */
function parseExtraChoreRequest(data) {
  const templateId = cleanText(data?.templateId, 128);
  const title = cleanText(data?.title, MAX_EXTRA_TITLE_LENGTH + 1);
  const note = cleanText(data?.note, MAX_EXTRA_NOTE_LENGTH);
  if (templateId) return { templateId, note };
  if (!title) throw new Error("Pick a chore or type what you did.");
  if (title.length > MAX_EXTRA_TITLE_LENGTH) {
    throw new Error(`Keep the chore name under ${MAX_EXTRA_TITLE_LENGTH} characters.`);
  }
  return { title, note };
}

/** A valid IANA time zone from the client, or the fallback. */
function resolveTimeZone(value, fallback) {
  const candidate = cleanText(value, 64);
  if (!candidate) return fallback;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: candidate });
    return candidate;
  } catch {
    return fallback;
  }
}

module.exports = {
  DEFAULT_EXTRA_DAILY_LIMIT,
  MAX_EXTRA_DAILY_LIMIT,
  MAX_EXTRA_TITLE_LENGTH,
  normalizeExtraChoreSettings,
  extrasAllowedFor,
  buildExtraChoreOptions,
  parseExtraChoreRequest,
  resolveTimeZone,
};
