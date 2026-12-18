import React, { useMemo, useState } from 'react';
import { Alert, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { collection, doc, serverTimestamp, setDoc } from '@react-native-firebase/firestore';

import { db } from '../firebase';
import { CalendarEvent, Profile, Routine, RoutineCompletion } from '../types';
import { dateKey } from '../utils/schedule';
import { cardShadow, colors, fonts, radii, text } from '../theme';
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
  // Finished routines fold to one line; tapping one opens it again.
  const [openRoutineIds, setOpenRoutineIds] = useState<Record<string, boolean>>({});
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
        <View style={styles.headerCopy}>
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
        const finished = routine.items.length > 0 && completedCount === routine.items.length;
        const folded = finished && !openRoutineIds[routine.id];
        if (folded) {
          return (
            <TouchableOpacity
              key={routine.id}
              accessibilityRole="button"
              accessibilityLabel={`${routine.title} routine done. Tap to show it.`}
              style={[styles.routineCard, styles.routineFolded]}
              onPress={() => setOpenRoutineIds((current) => ({ ...current, [routine.id]: true }))}
            >
              <View style={styles.foldedCheck}>
                <Ionicons name="checkmark" size={16} color={colors.white} />
              </View>
              <Text style={styles.foldedTitle} numberOfLines={1}>{routine.title}</Text>
              <Text style={styles.foldedDone}>All done</Text>
              <Ionicons name="chevron-down" size={18} color={colors.inkMuted} />
            </TouchableOpacity>
          );
        }
        return (
          <View key={routine.id} style={styles.routineCard}>
            <TouchableOpacity
              accessibilityRole="button"
              disabled={!finished}
              style={styles.routineHeader}
              onPress={() => setOpenRoutineIds((current) => ({ ...current, [routine.id]: false }))}
            >
              <View>
                <Text style={styles.routinePeriod}>{ROUTINE_TIME_LABELS[routine.timeOfDay]}</Text>
                <Text style={styles.routineTitle}>{routine.title}</Text>
              </View>
              <Text style={styles.progress}>{completedCount}/{routine.items.length}</Text>
            </TouchableOpacity>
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
                    {checked ? <Ionicons name="checkmark" size={16} color={colors.white} /> : null}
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
  headerCopy: { flex: 1, marginRight: 12 },
  eyebrow: text.eyebrow,
  title: { ...text.sectionTitle, marginTop: 2 },
  link: { color: colors.primaryDark, fontSize: 14, fontFamily: fonts.bodyHeavy, paddingVertical: 8 },
  routineCard: { backgroundColor: colors.surface, borderRadius: radii.lg, padding: 16, marginBottom: 10, ...cardShadow },
  routineHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 },
  routinePeriod: { fontFamily: fonts.bodyHeavy, color: colors.bountyInk, fontSize: 11, letterSpacing: 0.6, textTransform: 'uppercase' },
  routineTitle: { fontFamily: fonts.display, color: colors.ink, fontSize: 19, marginTop: 2 },
  progress: { fontFamily: fonts.displayBold, color: colors.done, fontSize: 15, backgroundColor: colors.doneSoft, borderRadius: radii.pill, paddingHorizontal: 10, paddingVertical: 3, overflow: 'hidden' },
  routineFolded: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12, minHeight: 52 },
  foldedCheck: { width: 26, height: 26, borderRadius: 13, backgroundColor: colors.done, alignItems: 'center', justifyContent: 'center', marginRight: 10 },
  foldedTitle: { flex: 1, fontFamily: fonts.display, color: colors.ink, fontSize: 17 },
  foldedDone: { fontFamily: fonts.bodyHeavy, color: colors.done, fontSize: 13, marginRight: 6 },
  itemRow: { flexDirection: 'row', alignItems: 'center', minHeight: 44, paddingVertical: 5 },
  checkbox: { width: 28, height: 28, borderRadius: 9, borderWidth: 2, borderColor: colors.line, backgroundColor: colors.ground, alignItems: 'center', justifyContent: 'center', marginRight: 12 },
  checkboxChecked: { backgroundColor: colors.done, borderColor: colors.done },
  itemLabel: { flex: 1, fontFamily: fonts.bodyBold, color: colors.ink, fontSize: 16 },
  itemLabelChecked: { color: colors.inkMuted, textDecorationLine: 'line-through' },
  eventsSection: { backgroundColor: colors.surface, borderRadius: radii.lg, padding: 16, ...cardShadow },
  eventsTitle: { fontFamily: fonts.display, color: colors.ink, fontSize: 18, marginBottom: 6 },
  eventRow: { flexDirection: 'row', alignItems: 'center', minHeight: 44 },
  eventDot: { width: 10, height: 10, borderRadius: 5, marginRight: 10 },
  eventTime: { width: 78, fontFamily: fonts.bodyHeavy, color: colors.inkMuted, fontSize: 13 },
  eventCopy: { flex: 1 },
  eventTitle: { fontFamily: fonts.bodyHeavy, color: colors.ink, fontSize: 15 },
  eventLocation: { ...text.meta, fontSize: 12, marginTop: 1 },
});
