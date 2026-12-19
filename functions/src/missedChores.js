// Decides which copies of a repeating chore schedule count as "missed".
//
// A schedule makes one chore per day it runs, with the id
// "<templateId>_<YYYY-MM-DD>". Once the next copy's day has started, an older
// copy the kid never turned in is marked missed so the kid's Today screen only
// ever shows one card per schedule. Copies already turned in for approval, or
// approved, are never touched. A one-off made by tapping "Use" on a template
// also carries templateId, but its id has no date suffix, so it is left alone.

const MISSABLE_STATUSES = new Set(["pending", "in_progress", "redo"]);

function isScheduleCopy(templateId, chore) {
  return (
    typeof chore?.id === "string" &&
    chore.id.startsWith(`${templateId}_`) &&
    typeof chore.scheduledDate === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(chore.scheduledDate)
  );
}

/**
 * @param {string} templateId
 * @param {Array<{id: string, status?: string, scheduledDate?: string, archivedAt?: unknown}>} chores
 *   Unarchived chores that carry this templateId.
 * @param {string} todayKey Today's date (YYYY-MM-DD) in the schedule's time zone.
 * @returns {string[]} Ids of the chores to mark missed.
 */
function findMissedScheduleCopies(templateId, chores, todayKey) {
  const copies = (chores || []).filter(
    (chore) => isScheduleCopy(templateId, chore) && chore.archivedAt == null
  );

  // The newest copy whose day has already started is the one the kid should see.
  let currentDate = null;
  copies.forEach((chore) => {
    if (chore.status === "missed") return;
    if (chore.scheduledDate > todayKey) return;
    if (!currentDate || chore.scheduledDate > currentDate) currentDate = chore.scheduledDate;
  });
  if (!currentDate) return [];

  return copies
    .filter((chore) => MISSABLE_STATUSES.has(chore.status) && chore.scheduledDate < currentDate)
    .map((chore) => chore.id);
}

module.exports = { findMissedScheduleCopies, MISSABLE_STATUSES };
