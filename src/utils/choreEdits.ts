import { collection, deleteDoc, doc, updateDoc } from '@react-native-firebase/firestore';
import { db } from '../firebase';
import { Chore } from '../types';

// Small edits made from the chore details sheet. Approving, redos and photo
// proof live in hooks/useChoreActions.

const choreRef = (choreId: string) => doc(collection(db, 'chores'), choreId);

export const editChoreDetails = (choreId: string, title: string, points: number) =>
  updateDoc(choreRef(choreId), { title, points });

export const deleteChore = (choreId: string) => deleteDoc(choreRef(choreId));

/** Tick or untick one step. Ticked steps carry a "✓ " prefix; touching a step starts the chore. */
export const toggleChoreStep = (chore: Chore, index: number) => {
  const steps = [...(chore.steps || [])];
  steps[index] = steps[index].startsWith('✓ ') ? steps[index].substring(2) : `✓ ${steps[index]}`;
  return updateDoc(choreRef(chore.id), { steps, status: 'in_progress' });
};
