import React, { useMemo, useState } from 'react';
import { Alert, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { collection, doc, serverTimestamp, setDoc } from '@react-native-firebase/firestore';

import { db } from '../firebase';
import { CalendarEvent, Profile, Routine, RoutineCompletion } from '../types';
import { dateKey } from '../utils/schedule';
import {
  completionDocumentId,
  EVENT_CATEGORY_COLORS,
  formatEventTime,
  isRoutineScheduledForDate,
  occurrencesForDay,
  ROUTINE_TIME_LABELS,
} from '../utils/planner';

interface TodayPlannerCardProps {
  profile: Profile;
  routines: Routine[];
  completions: RoutineCompletion[];
  calendarEvents: CalendarEvent[];
  onOpenPlanner?: () => void;
}

const ROUTINE_ORDER: Record<Routine['timeOfDay'], number> = {
  morning: 0,
  after_school: 1,
  evening: 2,
  bedtime: 3,
};

export const TodayPlannerCard: React.FC<TodayPlannerCardProps> = ({
  profile,
  routines,
  completions,
  calendarEvents,
  onOpenPlanner,
}) => {
  const [savingItemId, setSavingItemId] = useState<string | null>(null);
  const today = new Date();
  const todayKey = dateKey(today);
  const todayRoutines = routines
    .filter((routine) => routine.assignedToUid === profile.uid)
    .filter((routine) => isRoutineScheduledForDate(routine, today))
    .sort((left, right) => ROUTINE_ORDER[left.timeOfDay] - ROUTINE_ORDER[right.timeOfDay]);
  const todayEvents = occurrencesForDay(calendarEvents, today).slice(0, 4);
  const completionByRoutine = useMemo(
    () => new Map(completions.map((completion) => [completion.routineId, completion])),
    [completions]
  );

  const toggleItem = async (routine: Routine, itemId: string) => {
    if (savingItemId) return;
    const completion = completionByRoutine.get(routine.id);
    const currentIds = new Set(completion?.completedItemIds || []);
    if (currentIds.has(itemId)) currentIds.delete(itemId);
    else currentIds.add(itemId);

    setSavingItemId(itemId);
    try {
      const completionId = completionDocumentId(routine.id, profile.uid, today);
      await setDoc(doc(collection(db, 'routineCompletions'), completionId), {
        routineId: routine.id,
        familyCode: profile.familyCode,
        assignedToUid: profile.uid,
        dateKey: todayKey,
        completedItemIds: Array.from(currentIds),
        updatedAt: serverTimestamp(),
        updatedByUid: profile.uid,
      }, { merge: true });
    } catch (error) {
      console.error('Failed to update routine item', error);
      Alert.alert('Could Not Update Routine', 'Check your connection and try again.');
    } finally {
      setSavingItemId(null);
    }
  };

  if (!todayRoutines.length && !todayEvents.length) return null;

  return (
    <View style={styles.wrapper}>
      <View style={styles.header}>
        <View>
          <Text style={styles.eyebrow}>TODAY</Text>
          <Text style={styles.title}>Routine & schedule</Text>
        </View>
        {onOpenPlanner ? (
          <TouchableOpacity accessibilityRole="button" onPress={onOpenPlanner}>
            <Text style={styles.link}>Open planner</Text>
          </TouchableOpacity>
        ) : null}
      </View>

      {todayRoutines.map((routine) => {
        const completedIds = new Set(completionByRoutine.get(routine.id)?.completedItemIds || []);
        const completedCount = routine.items.filter((item) => completedIds.has(item.id)).length;
        return (
          <View key={routine.id} style={styles.routineCard}>
            <View style={styles.routineHeader}>
              <View>
                <Text style={styles.routinePeriod}>{ROUTINE_TIME_LABELS[routine.timeOfDay]}</Text>
                <Text style={styles.routineTitle}>{routine.title}</Text>
              </View>
              <Text style={styles.progress}>{completedCount}/{routine.items.length}</Text>
            </View>
            {routine.items.map((item) => {
              const checked = completedIds.has(item.id);
              return (
                <TouchableOpacity
                  key={item.id}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked, disabled: savingItemId === item.id }}
                  style={styles.itemRow}
                  disabled={savingItemId === item.id}
                  onPress={() => void toggleItem(routine, item.id)}
                >
                  <View style={[styles.checkbox, checked && styles.checkboxChecked]}>
                    {checked ? <Ionicons name="checkmark" size={16} color="#FFFFFF" /> : null}
                  </View>
                  <Text style={[styles.itemLabel, checked && styles.itemLabelChecked]}>{item.label}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
        );
      })}

      {todayEvents.length ? (
        <View style={styles.eventsSection}>
          <Text style={styles.eventsTitle}>Coming up</Text>
          {todayEvents.map((occurrence) => {
            const color = EVENT_CATEGORY_COLORS[occurrence.event.category] || EVENT_CATEGORY_COLORS.other;
            return (
              <View key={occurrence.key} style={styles.eventRow}>
                <View style={[styles.eventDot, { backgroundColor: color }]} />
                <Text style={styles.eventTime}>{formatEventTime(occurrence)}</Text>
                <View style={styles.eventCopy}>
                  <Text style={styles.eventTitle}>{occurrence.event.title}</Text>
                  {occurrence.event.location ? <Text style={styles.eventLocation}>{occurrence.event.location}</Text> : null}
                </View>
              </View>
            );
          })}
        </View>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  wrapper: { marginTop: 18 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end', marginBottom: 10 },
  eyebrow: { color: '#64748B', fontSize: 10, fontWeight: '800', letterSpacing: 1 },
  title: { color: '#0F172A', fontSize: 20, fontWeight: '800', marginTop: 3 },
  link: { color: '#2563EB', fontSize: 13, fontWeight: '700' },
  routineCard: { backgroundColor: '#FFFFFF', borderRadius: 16, borderWidth: 1, borderColor: '#E2E8F0', padding: 16, marginBottom: 10 },
  routineHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 },
  routinePeriod: { color: '#7C3AED', fontSize: 10, fontWeight: '800', letterSpacing: 0.8, textTransform: 'uppercase' },
  routineTitle: { color: '#0F172A', fontSize: 17, fontWeight: '800', marginTop: 2 },
  progress: { color: '#2563EB', fontSize: 13, fontWeight: '800' },
  itemRow: { flexDirection: 'row', alignItems: 'center', minHeight: 42, paddingVertical: 5 },
  checkbox: { width: 25, height: 25, borderRadius: 8, borderWidth: 2, borderColor: '#CBD5E1', alignItems: 'center', justifyContent: 'center', marginRight: 11 },
  checkboxChecked: { backgroundColor: '#10B981', borderColor: '#10B981' },
  itemLabel: { flex: 1, color: '#334155', fontSize: 15, fontWeight: '600' },
  itemLabelChecked: { color: '#94A3B8', textDecorationLine: 'line-through' },
  eventsSection: { backgroundColor: '#FFFFFF', borderRadius: 16, borderWidth: 1, borderColor: '#E2E8F0', padding: 16 },
  eventsTitle: { color: '#0F172A', fontSize: 16, fontWeight: '800', marginBottom: 9 },
  eventRow: { flexDirection: 'row', alignItems: 'center', minHeight: 44 },
  eventDot: { width: 9, height: 9, borderRadius: 5, marginRight: 10 },
  eventTime: { width: 74, color: '#475569', fontSize: 12, fontWeight: '700' },
  eventCopy: { flex: 1 },
  eventTitle: { color: '#0F172A', fontSize: 14, fontWeight: '700' },
  eventLocation: { color: '#94A3B8', fontSize: 12, marginTop: 1 },
});
