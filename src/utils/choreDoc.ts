import { serverTimestamp } from '@react-native-firebase/firestore';
import { timestampFromDate } from '../firebase';
import { dateKey } from './schedule';

/** What a parent decides about a new chore. Everything else on the record starts the same every time. */
export type NewChoreFields = {
  title: string;
  description: string;
  points: number;
  assignedTo: string;
  assignedToUid: string | null;
  isBounty: boolean;
  familyCode: string;
  dueAt: Date;
  templateId: string | null;
  steps?: string[];
};

/**
 * The one place the app spells out a new chore record. The server's copy is
 * functions/src/choreDoc.js; keep the two field lists the same.
 */
export const newChoreDoc = (fields: NewChoreFields) => ({
  title: fields.title,
  description: fields.description || '',
  points: fields.points,
  assignedTo: fields.assignedTo,
  assignedToUid: fields.assignedToUid || null,
  familyCode: fields.familyCode,
  status: 'pending',
  createdAt: serverTimestamp(),
  repeat: 'none',
  dueAt: timestampFromDate(fields.dueAt),
  steps: fields.steps || [],
  photoUrls: [],
  completedBy: null,
  completedByUid: null,
  completedAt: null,
  feedback: null,
  archived: false,
  archivedAt: null,
  isBounty: fields.isBounty,
  required: !fields.isBounty,
  templateId: fields.templateId,
  scheduledDate: dateKey(fields.dueAt),
});
