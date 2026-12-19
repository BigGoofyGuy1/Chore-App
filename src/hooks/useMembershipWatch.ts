import { useEffect, useRef } from 'react';
import { collection, doc, onSnapshot } from '@react-native-firebase/firestore';
import { db } from '../firebase';
import { snapshotExists } from '../utils/firestoreSnapshot';

/**
 * Calls onRemoved when the server deletes this member's profile, for example
 * after a parent removes them from the family. Cached snapshots are ignored so
 * an offline start can't sign anyone out.
 */
export function useMembershipWatch(uid: string | undefined, onRemoved: () => void) {
  const onRemovedRef = useRef(onRemoved);
  useEffect(() => {
    onRemovedRef.current = onRemoved;
  }, [onRemoved]);

  useEffect(() => {
    if (!uid) return;
    return onSnapshot(
      doc(collection(db, 'members'), uid),
      (snap) => {
        if (snapshotExists(snap) || snap.metadata?.fromCache) return;
        onRemovedRef.current();
      },
      (error) => console.warn('Membership listener error', error)
    );
  }, [uid]);
}
