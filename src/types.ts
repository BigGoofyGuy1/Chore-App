export type Role = "parent" | "child";

/**
 * "missed": a repeating schedule's copy the kid never turned in before the next
 * copy's day started. It leaves the kid's screens; parents see it for a week.
 * "declined": a parent turned down a kid's extra chore (only extras can be declined).
 */
export type ChoreStatus = "pending" | "in_progress" | "submitted" | "redo" | "approved" | "missed" | "declined";

export type RepeatInterval = "none" | "daily" | "weekly" | "monthly";

export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;

export type RoutineTimeOfDay = "morning" | "after_school" | "evening" | "bedtime";

export type RoutineItem = {
  id: string;
  label: string;
};

export type Routine = {
  id: string;
  title: string;
  familyCode: string;
  assignedToUid: string;
  assignedToName: string;
  timeOfDay: RoutineTimeOfDay;
  weekdays: Weekday[];
  items: RoutineItem[];
  active: boolean;
  createdAt?: any;
  updatedAt?: any;
  createdByUid?: string;
  createdByName?: string;
};

export type RoutineCompletion = {
  id: string;
  routineId: string;
  familyCode: string;
  assignedToUid: string;
  dateKey: string;
  completedItemIds: string[];
  updatedAt?: any;
  updatedByUid?: string;
};

export type CalendarRepeat = "none" | "daily" | "weekly" | "monthly";

export type CalendarEvent = {
  id: string;
  title: string;
  familyCode: string;
  startAt: any;
  endAt: any;
  allDay: boolean;
  repeat: CalendarRepeat;
  assignedToUids: string[];
  category: string;
  location?: string;
  notes?: string;
  createdAt?: any;
  updatedAt?: any;
  createdByUid?: string;
  createdByName?: string;
};

export type ChoreSchedule = {
  weekdays: Weekday[];
  hour: number;
  minute: number;
  timezone?: string;
};

export type WeeklyConsistency = {
  weekKey: string;
  completedDays: string[];
  goalDays: number;
  bonusPoints: number;
  bonusAwarded: boolean;
};

export type Profile = {
  uid: string;
  displayName: string;
  familyCode: string;
  role: Role;
  points?: number;
  pushToken?: string;
  pinnedRewardId?: string | null;
  weeklyConsistency?: WeeklyConsistency;
};

export type FamilyReminderSettings = {
  morningReminderHour: number;
  morningReminderMinute: number;
  finalReminderLeadMinutes: number;
};

/** Kids turning in chores nobody assigned. */
export type ExtraChoreSettings = {
  /** Most extras one kid can turn in per day. */
  dailyLimit: number;
  /** Kids with the "Allow extra chores" switch off. */
  disabledUids: string[];
};

export type FamilySettings = {
  familyCode: string;
  ownerUid?: string | null;
  reminderSettings: FamilyReminderSettings;
  extraChores: ExtraChoreSettings;
  updatedAt?: any;
  updatedByUid?: string | null;
  updatedByName?: string | null;
};

export type Chore = {
  id: string;
  title: string;
  assignedTo: string;
  assignedToUid?: string | null;
  isBounty?: boolean;
  familyCode: string;
  status: ChoreStatus;
  description?: string;
  photoUrls?: string[];
  completedBy?: string;
  completedByUid?: string | null;
  createdAt?: any;
  completedAt?: any;
  dueAt?: any;
  feedback?: string;
  steps?: string[];
  repeat: RepeatInterval;
  points: number;
  archived?: boolean;
  archivedAt?: any;
  sourceChoreId?: string;
  templateId?: string | null;
  scheduledDate?: string | null;
  required?: boolean;
  /** When the server marked a scheduled chore missed. */
  missedAt?: any;
  /** True when a parent gave credit for a missed chore after the fact. */
  lateCredit?: boolean;
  /** A chore the kid did without it being assigned, waiting on a parent. */
  isExtra?: boolean;
  /** "template": picked from saved chores (points come from it); "custom": typed in (parent sets points). */
  extraSource?: "template" | "custom";
  extraTemplateId?: string | null;
  /** The day (YYYY-MM-DD) the kid turned the extra in, for the daily limit. */
  extraDateKey?: string;
  declinedAt?: any;
};

export type ChoreTemplate = {
  id: string;
  title: string;
  description?: string;
  points: number;
  assignedTo: string;
  assignedToUid?: string | null;
  isBounty?: boolean;
  required: boolean;
  familyCode: string;
  steps?: string[];
  schedule: ChoreSchedule;
  nextDueAt?: unknown;
  /** True while a repeating schedule is making chores. */
  active: boolean;
  /** True when a parent paused a repeating schedule (active is false then). */
  paused?: boolean;
  createdAt?: any;
  updatedAt?: any;
  createdByUid?: string;
  createdByName?: string;
};

export type Reward = {
  id: string;
  title: string;
  points: number;
  familyCode: string;
};

export type RedemptionStatus = "pending" | "approved" | "denied";

export type Redemption = {
  id: string;
  rewardId: string;
  rewardTitle: string;
  points: number;
  requesterUid: string;
  requesterName: string;
  familyCode: string;
  status: RedemptionStatus;
  createdAt?: any;
  decidedAt?: any;
  decidedByUid?: string;
  decidedByName?: string;
};

export type PointsLogSource = "manual_adjustment" | "chore_approved" | "redemption" | "weekly_consistency_bonus";

export type PointsLog = {
  id: string;
  familyCode: string;
  memberUid: string;
  memberName: string;
  pointsDelta: number;
  note?: string;
  createdAt?: any;
  createdByUid?: string;
  createdByName?: string;
  source?: PointsLogSource;
  choreId?: string;
};
