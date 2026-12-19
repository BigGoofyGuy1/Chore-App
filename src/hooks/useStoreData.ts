import { useEffect, useState } from 'react';
import { collection, onSnapshot, orderBy, query, where } from '@react-native-firebase/firestore';
import { db } from '../firebase';
import { PointsLog, Redemption } from '../types';

/** Live list of the family's reward requests, newest first. */
export function useRedemptions(familyCode: string | undefined) {
  const [redemptions, setRedemptions] = useState<Redemption[]>([]);

  useEffect(() => {
    if (!familyCode) {
      setRedemptions([]);
      return;
    }
    return onSnapshot(
      query(collection(db, 'redemptions'), where('familyCode', '==', familyCode), orderBy('createdAt', 'desc')),
      (snap) => setRedemptions(snap.docs.map((d) => ({ id: d.id, ...d.data() } as Redemption))),
      (err) => console.error('Redemptions Listener Error:', err)
    );
  }, [familyCode]);

  return redemptions;
}

/** Live points history for one member, newest first. Empty until a member is picked. */
export function usePointsLogs(familyCode: string | undefined, memberUid: string | null) {
  const [logs, setLogs] = useState<PointsLog[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!familyCode || !memberUid) {
      setLogs([]);
      return;
    }
    setLoading(true);
    return onSnapshot(
      query(
        collection(db, 'pointsLogs'),
        where('familyCode', '==', familyCode),
        where('memberUid', '==', memberUid),
        orderBy('createdAt', 'desc')
      ),
      (snap) => {
        setLogs(snap.docs.map((d) => ({ id: d.id, ...d.data() } as PointsLog)));
        setLoading(false);
      },
      (err) => {
        console.error('Points Logs Listener Error:', err);
        setLoading(false);
      }
    );
  }, [familyCode, memberUid]);

  return { logs, loading };
}
