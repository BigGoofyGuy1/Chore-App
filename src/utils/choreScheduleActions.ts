import {
  collection,
  doc,
  addDoc,
  getDocs,
  query,
  serverTimestamp,
  where,
  writeBatch,
} from '@react-native-firebase/firestore';
import { db, timestampFromDate } from '../firebase';
import { ChoreSchedule, ChoreTemplate, Profile } from '../types';
import { newChoreDoc } from './choreDoc';
import { toDate } from './date';
import { dateKey, nextOpenScheduledDate, nextScheduledDate } from './schedule';

type Occurrence = { id: string; status?: string; dueAt?: unknown };

/** Fields a parent can change on a repeating schedule. */
export type ScheduleDetails = {
  title: string;
  description: string;
  points: number;
  assignedTo: string;
  assignedToUid: string | null;
  isBounty: boolean;
  schedule: ChoreSchedule;
};

const loadOccurrences = async (template: Pick<ChoreTemplate, 'id' | 'familyCode'>) => {
  const snap = await getDocs(
    query(
      collection(db, 'chores'),
      where('familyCode', '==', template.familyCode),
      where('templateId', '==', template.id)
    )
  );
  // Only chores the schedule itself made (id "<templateId>_<date>"); a one-off
  // assigned by tapping "Use" on the template also carries templateId but is left alone.
  return snap.docs
    .map((choreDoc) => ({ id: choreDoc.id, ...(choreDoc.data() as object) } as Occurrence))
    .filter((occurrence: Occurrence) => occurrence.id.startsWith(`${template.id}_`));
};

/**
 * Chores this schedule already made that the kid hasn't started and that aren't due yet.
 * Pausing, editing or deleting a schedule removes these; finished, turned-in and
 * overdue chores stay so no work or points are lost.
 */
const splitOccurrences = (occurrences: Occurrence[], now: Date) => {
  const upcoming: Occurrence[] = [];
  const kept: Occurrence[] = [];
  occurrences.forEach((occurrence) => {
    const dueAt = toDate(occurrence.dueAt);
    if (occurrence.status === 'pending' && dueAt && dueAt.getTime() > now.getTime()) {
      upcoming.push(occurrence);
    } else {
      kept.push(occurrence);
    }
  });
  return { upcoming, kept };
};

const occurrenceData = (template: ChoreTemplate & ScheduleDetails, dueAt: Date) =>
  newChoreDoc({ ...template, dueAt, templateId: template.id, steps: template.steps || [] });

export type RestartResult = { choreId: string | null; isNewChore: boolean; firstDueAt: Date | null };

/**
 * Saves a schedule as running: clears its upcoming chores, makes the next one
 * right away (the server keeps making the rest), and points nextDueAt past it.
 */
const writeRunningSchedule = async (
  template: ChoreTemplate,
  details: ScheduleDetails,
  profile: Profile,
  now: Date = new Date()
): Promise<RestartResult> => {
  const occurrences = await loadOccurrences(template);
  const { upcoming, kept } = splitOccurrences(occurrences, now);
  const taken = new Set(
    kept.map((occurrence) => {
      const dueAt = toDate(occurrence.dueAt);
      return dueAt ? dateKey(dueAt) : occurrence.id.split('_').pop() || '';
    })
  );
  const firstDueAt = nextOpenScheduledDate(details.schedule, now, taken);
  const followingDueAt = firstDueAt
    ? nextOpenScheduledDate(details.schedule, firstDueAt, new Set([...taken, dateKey(firstDueAt)]))
    : null;

  const batch = writeBatch(db);
  const templateRef = doc(collection(db, 'choreTemplates'), template.id);
  batch.update(templateRef, {
    ...details,
    required: !details.isBounty,
    active: true,
    paused: false,
    nextDueAt: followingDueAt ? timestampFromDate(followingDueAt) : firstDueAt ? timestampFromDate(firstDueAt) : null,
    updatedAt: serverTimestamp(),
    updatedByUid: profile.uid,
  });

  let choreId: string | null = null;
  let isNewChore = false;
  const firstId = firstDueAt ? `${template.id}_${dateKey(firstDueAt)}` : null;
  upcoming.forEach((occurrence) => {
    if (occurrence.id !== firstId) batch.delete(doc(collection(db, 'chores'), occurrence.id));
  });
  if (firstDueAt && firstId) {
    batch.set(
      doc(collection(db, 'chores'), firstId),
      occurrenceData({ ...template, ...details }, firstDueAt)
    );
    choreId = firstId;
    isNewChore = !upcoming.some((occurrence) => occurrence.id === firstId);
  }
  await batch.commit();
  return { choreId, isNewChore, firstDueAt };
};

/** Apply a parent's edits. A paused schedule stays paused. */
export const updateSchedule = async (
  template: ChoreTemplate,
  details: ScheduleDetails,
  profile: Profile
): Promise<RestartResult> => {
  if (template.paused && !template.active) {
    const occurrences = await loadOccurrences(template);
    const batch = writeBatch(db);
    splitOccurrences(occurrences, new Date()).upcoming.forEach((occurrence) =>
      batch.delete(doc(collection(db, 'chores'), occurrence.id))
    );
    batch.update(doc(collection(db, 'choreTemplates'), template.id), {
      ...details,
      required: !details.isBounty,
      updatedAt: serverTimestamp(),
      updatedByUid: profile.uid,
    });
    await batch.commit();
    return { choreId: null, isNewChore: false, firstDueAt: null };
  }
  return writeRunningSchedule(template, details, profile);
};

/** Turn a one-time template, or a paused schedule, into a running schedule. */
export const startSchedule = (template: ChoreTemplate, details: ScheduleDetails, profile: Profile) =>
  writeRunningSchedule(template, details, profile);

export const resumeSchedule = (template: ChoreTemplate, profile: Profile) =>
  writeRunningSchedule(
    template,
    {
      title: template.title,
      description: template.description || '',
      points: template.points,
      assignedTo: template.assignedTo,
      assignedToUid: template.assignedToUid || null,
      isBounty: template.isBounty === true,
      // Dates are worked out on this device, so save this device's zone with them.
      schedule: {
        ...template.schedule,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || template.schedule.timezone,
      },
    },
    profile
  );

/** Stop making chores and remove the ones that aren't due yet. */
export const pauseSchedule = async (template: ChoreTemplate, profile: Profile) => {
  const occurrences = await loadOccurrences(template);
  const { upcoming } = splitOccurrences(occurrences, new Date());
  const batch = writeBatch(db);
  upcoming.forEach((occurrence) => batch.delete(doc(collection(db, 'chores'), occurrence.id)));
  batch.update(doc(collection(db, 'choreTemplates'), template.id), {
    active: false,
    paused: true,
    nextDueAt: null,
    updatedAt: serverTimestamp(),
    updatedByUid: profile.uid,
  });
  await batch.commit();
  return upcoming.length;
};

/** Delete a schedule or template and its chores that aren't due yet. */
export const deleteSchedule = async (template: ChoreTemplate) => {
  const occurrences = await loadOccurrences(template);
  const { upcoming } = splitOccurrences(occurrences, new Date());
  const batch = writeBatch(db);
  upcoming.forEach((occurrence) => batch.delete(doc(collection(db, 'chores'), occurrence.id)));
  batch.delete(doc(collection(db, 'choreTemplates'), template.id));
  await batch.commit();
  return upcoming.length;
};

/**
 * Save a parent's edits to a one-time saved template. It stays a template:
 * nothing is assigned and chores already made from it keep their old details.
 * Only the default time changes on its schedule.
 */
export const updateTemplate = async (
  template: ChoreTemplate,
  details: ScheduleDetails,
  profile: Profile
) => {
  const batch = writeBatch(db);
  batch.update(doc(collection(db, 'choreTemplates'), template.id), {
    title: details.title,
    description: details.description,
    points: details.points,
    assignedTo: details.assignedTo,
    assignedToUid: details.assignedToUid,
    isBounty: details.isBounty,
    required: !details.isBounty,
    schedule: {
      ...template.schedule,
      hour: details.schedule.hour,
      minute: details.schedule.minute,
    },
    updatedAt: serverTimestamp(),
    updatedByUid: profile.uid,
  });
  await batch.commit();
};

export type NewChoreRequest = {
  details: ScheduleDetails;
  dueAt: Date;
  profile: Profile;
  /** Start a new repeating schedule instead of a one-time chore. */
  repeat: boolean;
  /** Also keep the details as a reusable one-time template. */
  saveAsTemplate: boolean;
  /** The saved template the form was filled from, if any. */
  fromTemplateId: string | null;
};

/**
 * Assign a new chore from the Assign form. A repeating chore also creates its
 * schedule (the server keeps making the later copies). Returns the chore's id.
 */
export const assignNewChore = async ({
  details,
  dueAt,
  profile,
  repeat,
  saveAsTemplate,
  fromTemplateId,
}: NewChoreRequest): Promise<string> => {
  const createTemplate = repeat || (!fromTemplateId && saveAsTemplate);
  const templateRef = createTemplate ? doc(collection(db, 'choreTemplates')) : null;
  const templateId = templateRef?.id || fromTemplateId || null;
  const choreData = newChoreDoc({ ...details, familyCode: profile.familyCode, dueAt, templateId });

  if (!templateRef) {
    const choreRef = await addDoc(collection(db, 'chores'), choreData);
    return choreRef.id;
  }

  const followingDueAt = nextScheduledDate(details.schedule, dueAt, false);
  const choreRef = repeat
    ? doc(collection(db, 'chores'), `${templateRef.id}_${dateKey(dueAt)}`)
    : doc(collection(db, 'chores'));
  const batch = writeBatch(db);
  batch.set(templateRef, {
    ...details,
    required: !details.isBounty,
    familyCode: profile.familyCode,
    steps: [],
    nextDueAt: timestampFromDate(followingDueAt || dueAt),
    active: repeat,
    paused: false,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    createdByUid: profile.uid,
    createdByName: profile.displayName,
  });
  batch.set(choreRef, choreData);
  await batch.commit();
  return choreRef.id;
};
