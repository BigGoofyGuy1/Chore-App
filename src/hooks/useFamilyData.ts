import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { 
  collection, 
  doc,
  query, 
  updateDoc,
  where, 
  orderBy, 
  onSnapshot 
} from '@react-native-firebase/firestore';
import { db } from '../firebase';
import {
  CalendarEvent,
  Chore,
  ChoreTemplate,
  FamilySettings,
  Profile,
  Reward,
  Routine,
  RoutineCompletion,
} from '../types';
import { buildFamilySettings } from '../utils/familySettings';
import { normalizeName } from '../utils/nameMatch';
import { snapshotExists } from '../utils/firestoreSnapshot';
import { dateKey } from '../utils/schedule';

export function useFamilyData(profile: Profile | null) {
  const [chores, setChores] = useState<Chore[]>([]);
  const [choreTemplates, setChoreTemplates] = useState<ChoreTemplate[]>([]);
  const [memberProfiles, setMemberProfiles] = useState<Profile[]>([]);
  const [privatePushTokens, setPrivatePushTokens] = useState<Record<string, string>>({});
  const [rewards, setRewards] = useState<Reward[]>([]);
  const [routines, setRoutines] = useState<Routine[]>([]);
  const [routineCompletions, setRoutineCompletions] = useState<RoutineCompletion[]>([]);
  const [calendarEvents, setCalendarEvents] = useState<CalendarEvent[]>([]);
  const [currentDateKey, setCurrentDateKey] = useState(() => dateKey(new Date()));
  const [familySettings, setFamilySettings] = useState<FamilySettings>(() =>
    buildFamilySettings(profile?.familyCode || "")
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const backfillProcessed = useRef<Set<string>>(new Set());
  // Pull to refresh restarts every listener so the next snapshot comes fresh
  // from the server, even if a listener went quiet while the app slept.
  const [refreshKey, setRefreshKey] = useState(0);
  const refreshWaiters = useRef<Array<() => void>>([]);
  const loadedFamilyKey = useRef<string | null>(null);

  const finishRefresh = useCallback(() => {
    const waiters = refreshWaiters.current;
    refreshWaiters.current = [];
    waiters.forEach((resolve) => resolve());
  }, []);

  /** Re-read family data. Resolves once chores arrive from the server (or after 8 seconds). */
  const refresh = useCallback(() => new Promise<void>((resolve) => {
    const timeout = setTimeout(finishRefresh, 8_000);
    refreshWaiters.current.push(() => {
      clearTimeout(timeout);
      resolve();
    });
    setRefreshKey((key) => key + 1);
  }), [finishRefresh]);

  const familyMembers = useMemo(
    () => memberProfiles.map((member) => ({
      ...member,
      pushToken: profile?.role === "parent" ? privatePushTokens[member.uid] : undefined,
    })),
    [memberProfiles, privatePushTokens, profile?.role]
  );

  useEffect(() => {
    const timer = setInterval(() => {
      const nextDateKey = dateKey(new Date());
      setCurrentDateKey((current) => current === nextDateKey ? current : nextDateKey);
    }, 60_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!profile?.familyCode) {
      loadedFamilyKey.current = null;
      finishRefresh();
      setChores([]);
      setChoreTemplates([]);
      setMemberProfiles([]);
      setPrivatePushTokens({});
      setRewards([]);
      setRoutines([]);
      setRoutineCompletions([]);
      setCalendarEvents([]);
      setFamilySettings(buildFamilySettings(""));
      setError(null);
      setLoading(false);
      return;
    }

    // Only wipe the screen when the signed-in family member changes. A refresh
    // or a new day keeps what's showing until the fresh snapshots replace it.
    const familyKey = [profile.familyCode, profile.role, profile.uid, profile.displayName].join("|");
    const sameFamily = loadedFamilyKey.current === familyKey;
    loadedFamilyKey.current = familyKey;
    setError(null);
    if (!sameFamily) {
      setLoading(true);
      setChores([]);
      setChoreTemplates([]);
      setMemberProfiles([]);
      setPrivatePushTokens({});
      setRewards([]);
      setRoutines([]);
      setRoutineCompletions([]);
      setCalendarEvents([]);
      setFamilySettings(buildFamilySettings(profile.familyCode));
    }

    const choreBuckets = new Map<string, Chore[]>();
    const choreUnsubscribes: Array<() => void> = [];
    const reportListenerError = (scope: string, listenerError: unknown) => {
      console.error(`${scope} Listener Error:`, listenerError);
      finishRefresh();
      setError(`Some family data could not load (${scope.toLowerCase()}).`);
      setLoading(false);
    };
    const updateChoreBucket = (bucket: string, nextChores: Chore[]) => {
      choreBuckets.set(bucket, nextChores);
      const merged = new Map<string, Chore>();
      choreBuckets.forEach((items) => items.forEach((chore) => merged.set(chore.id, chore)));
      setChores(
        Array.from(merged.values()).sort((a, b) => {
          const aMillis = a.createdAt?.toMillis?.() ?? a.createdAt?.toDate?.()?.getTime?.() ?? 0;
          const bMillis = b.createdAt?.toMillis?.() ?? b.createdAt?.toDate?.()?.getTime?.() ?? 0;
          return bMillis - aMillis;
        })
      );
    };
    const subscribeToChores = (bucket: string, choresQuery: ReturnType<typeof query>) => {
      // Metadata changes let a refresh tell a cached snapshot from the server's.
      choreUnsubscribes.push(onSnapshot(
        choresQuery,
        { includeMetadataChanges: true },
        (snap) => {
          // A refresh ends on server data, not on the cached copy the
          // restarted listener hands back first (the 8s timeout covers offline).
          if (!snap.metadata?.fromCache) finishRefresh();
          // Skip re-rendering when only the metadata changed.
          if (choreBuckets.has(bucket) && snap.docChanges().length === 0) return;
          updateChoreBucket(
            bucket,
            snap.docs.map((item) => ({
              id: item.id,
              ...(item.data() as Omit<Chore, "id">),
            }))
          );
        },
        (listenerError) => reportListenerError(`Chores: ${bucket}`, listenerError)
      ));
    };

    if (profile.role === "parent") {
      subscribeToChores("family", query(
        collection(db, "chores"),
        where("familyCode", "==", profile.familyCode),
        where("archivedAt", "==", null),
        orderBy("createdAt", "desc")
      ));
    } else {
      subscribeToChores("assigned", query(
        collection(db, "chores"),
        where("familyCode", "==", profile.familyCode),
        where("archivedAt", "==", null),
        where("assignedToUid", "==", profile.uid)
      ));
      subscribeToChores("legacy", query(
        collection(db, "chores"),
        where("familyCode", "==", profile.familyCode),
        where("archivedAt", "==", null),
        where("assignedToUid", "==", null),
        where("assignedTo", "==", profile.displayName)
      ));
      subscribeToChores("bounties", query(
        collection(db, "chores"),
        where("familyCode", "==", profile.familyCode),
        where("archivedAt", "==", null),
        where("assignedToUid", "==", null),
        where("isBounty", "==", true)
      ));
    }

    const unsubscribeMembers = profile.role === "parent"
      ? onSnapshot(
          query(
            collection(db, "members"),
            where("familyCode", "==", profile.familyCode)
          ),
          (snap) => {
            setMemberProfiles(snap.docs.map(d => ({ uid: d.id, ...d.data() } as Profile)));
          },
          (listenerError) => reportListenerError("Members", listenerError)
        )
      : onSnapshot(
          doc(collection(db, "members"), profile.uid),
          (snap) => {
            setMemberProfiles(
              snapshotExists(snap) ? [{ uid: snap.id, ...snap.data() } as Profile] : []
            );
          },
          (listenerError) => reportListenerError("Member", listenerError)
        );

    const unsubscribePrivateMembers = profile.role === "parent"
      ? onSnapshot(
          query(
            collection(db, "memberPrivate"),
            where("familyCode", "==", profile.familyCode)
          ),
          (snap) => {
            const tokens: Record<string, string> = {};
            snap.docs.forEach((item) => {
              const pushToken = item.data()?.pushToken;
              if (typeof pushToken === "string" && pushToken) {
                tokens[item.id] = pushToken;
              }
            });
            setPrivatePushTokens(tokens);
          },
          (listenerError) => reportListenerError("Private members", listenerError)
        )
      : () => undefined;

    const templatesQuery = query(
      collection(db, "choreTemplates"),
      where("familyCode", "==", profile.familyCode)
    );

    const unsubscribeTemplates = profile.role === "parent"
      ? onSnapshot(templatesQuery, (snap) => {
          setChoreTemplates(
            snap.docs
              .map(d => ({ id: d.id, ...d.data() } as ChoreTemplate))
              .sort((a, b) => a.title.localeCompare(b.title, "en"))
          );
        }, (listenerError) => reportListenerError("Chore templates", listenerError))
      : () => undefined;

    const rewardsQuery = query(
      collection(db, "rewards"),
      where("familyCode", "==", profile.familyCode)
    );

    const familySettingsRef = doc(collection(db, "families"), profile.familyCode);

    const unsubscribeRewards = onSnapshot(rewardsQuery, (snap) => {
      setRewards(snap.docs.map(d => ({ id: d.id, ...d.data() } as Reward)));
      setLoading(false);
    }, (listenerError) => reportListenerError("Rewards", listenerError));

    const unsubscribeFamilySettings = onSnapshot(familySettingsRef, (snap) => {
      setFamilySettings(
        buildFamilySettings(profile.familyCode, snapshotExists(snap) ? (snap.data() as FamilySettings) : null)
      );
    }, (listenerError) => reportListenerError("Family settings", listenerError));

    const routinesQuery = profile.role === 'parent'
      ? query(collection(db, 'routines'), where('familyCode', '==', profile.familyCode))
      : query(
          collection(db, 'routines'),
          where('familyCode', '==', profile.familyCode),
          where('assignedToUid', '==', profile.uid)
        );
    const unsubscribeRoutines = onSnapshot(routinesQuery, (snap) => {
      setRoutines(
        snap.docs
          .map((item) => ({ id: item.id, ...item.data() } as Routine))
          .sort((left, right) => left.title.localeCompare(right.title, 'en'))
      );
    }, (listenerError) => reportListenerError('Routines', listenerError));

    const completionsQuery = profile.role === 'parent'
      ? query(
          collection(db, 'routineCompletions'),
          where('familyCode', '==', profile.familyCode),
          where('dateKey', '==', currentDateKey)
        )
      : query(
          collection(db, 'routineCompletions'),
          where('familyCode', '==', profile.familyCode),
          where('dateKey', '==', currentDateKey),
          where('assignedToUid', '==', profile.uid)
        );
    const unsubscribeRoutineCompletions = onSnapshot(completionsQuery, (snap) => {
      setRoutineCompletions(
        snap.docs.map((item) => ({ id: item.id, ...item.data() } as RoutineCompletion))
      );
    }, (listenerError) => reportListenerError('Routine progress', listenerError));

    const calendarQuery = query(
      collection(db, 'calendarEvents'),
      where('familyCode', '==', profile.familyCode)
    );
    const unsubscribeCalendarEvents = onSnapshot(calendarQuery, (snap) => {
      setCalendarEvents(
        snap.docs.map((item) => ({ id: item.id, ...item.data() } as CalendarEvent))
      );
    }, (listenerError) => reportListenerError('Family schedule', listenerError));

    // Each listener owns its own live updates. Do not hold the entire signed-in
    // shell behind one collection's first snapshot.
    setLoading(false);

    return () => {
      choreUnsubscribes.forEach((unsubscribe) => unsubscribe());
      unsubscribeMembers();
      unsubscribePrivateMembers();
      unsubscribeTemplates();
      unsubscribeRewards();
      unsubscribeFamilySettings();
      unsubscribeRoutines();
      unsubscribeRoutineCompletions();
      unsubscribeCalendarEvents();
    };
  }, [currentDateKey, finishRefresh, profile?.displayName, profile?.familyCode, profile?.role, profile?.uid, refreshKey]);

  useEffect(() => {
    if (!profile?.familyCode) return;
    if (profile.role !== 'parent') return;
    if (!familyMembers.length || !chores.length) return;

    const memberByName = new Map<string, Profile>();
    familyMembers.forEach((m) => {
      const key = normalizeName(m.displayName);
      if (key && !memberByName.has(key)) {
        memberByName.set(key, m);
      }
    });

    const updates: Promise<unknown>[] = [];

    chores.forEach((chore) => {
      if (chore.assignedToUid) return;
      if (chore.isBounty) return;
      if (backfillProcessed.current.has(chore.id)) return;
      const key = normalizeName(chore.assignedTo);
      if (!key || key === "anyone") return;
      const member = memberByName.get(key);
      if (!member) return;

      backfillProcessed.current.add(chore.id);
      const update: Partial<Chore> = { assignedToUid: member.uid };
      const normalizedAssignedTo = member.displayName?.trim();
      if (normalizedAssignedTo && chore.assignedTo !== normalizedAssignedTo) {
        update.assignedTo = normalizedAssignedTo;
      }
      updates.push(updateDoc(doc(collection(db, "chores"), chore.id), update));
    });

    if (updates.length) {
      Promise.allSettled(updates).catch((e) => {
        console.error("Backfill assignedToUid failed:", e);
      });
    }
  }, [chores, familyMembers, profile?.familyCode, profile?.role]);

  return {
    chores,
    choreTemplates,
    familyMembers,
    rewards,
    familySettings,
    routines,
    routineCompletions,
    calendarEvents,
    loading,
    error,
    refresh,
  };
}
