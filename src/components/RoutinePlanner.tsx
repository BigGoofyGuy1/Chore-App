import React, { useMemo, useState } from 'react';
import {
  Alert,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  serverTimestamp,
  updateDoc,
} from '@react-native-firebase/firestore';

import { db } from '../firebase';
import { Profile, Routine, RoutineItem, RoutineTimeOfDay, Weekday } from '../types';
import { ROUTINE_TIME_LABELS } from '../utils/planner';
import { WEEKDAY_LABELS } from '../utils/schedule';
import { Avatar } from './Avatar';
import { cardShadow, colors, field, fonts, placeholderColor, radii, text } from '../theme';

interface RoutinePlannerProps {
  profile: Profile;
  familyMembers: Profile[];
  routines: Routine[];
}

const TIME_OPTIONS = Object.keys(ROUTINE_TIME_LABELS) as RoutineTimeOfDay[];

const buildItems = (text: string, existing: RoutineItem[] = []) => {
  const existingByLabel = new Map(existing.map((item) => [item.label.trim().toLowerCase(), item]));
  return text
    .split('\n')
    .map((label) => label.trim())
    .filter(Boolean)
    .map((label, index) => existingByLabel.get(label.toLowerCase()) || {
      id: `item-${Date.now()}-${index}`,
      label,
    });
};

const weekdaySummary = (weekdays: Weekday[]) => {
  if (weekdays.length === 7) return 'Every day';
  if (weekdays.length === 5 && [1, 2, 3, 4, 5].every((day) => weekdays.includes(day as Weekday))) {
    return 'Weekdays';
  }
  return WEEKDAY_LABELS.filter((day) => weekdays.includes(day.value)).map((day) => day.label.slice(0, 3)).join(', ');
};

export const RoutinePlanner: React.FC<RoutinePlannerProps> = ({ profile, familyMembers, routines }) => {
  const insets = useSafeAreaInsets();
  const [editorVisible, setEditorVisible] = useState(false);
  const [editingRoutine, setEditingRoutine] = useState<Routine | null>(null);
  const [title, setTitle] = useState('');
  const [assignedToUid, setAssignedToUid] = useState('');
  const [timeOfDay, setTimeOfDay] = useState<RoutineTimeOfDay>('morning');
  const [weekdays, setWeekdays] = useState<Weekday[]>([1, 2, 3, 4, 5]);
  const [itemsText, setItemsText] = useState('Wake up\nBrush your teeth\nGet dressed\nMake your bed');
  const [saving, setSaving] = useState(false);

  const assignableMembers = useMemo(() => {
    const children = familyMembers.filter((member) => member.role === 'child');
    return children.length ? children : familyMembers;
  }, [familyMembers]);

  const openCreate = () => {
    setEditingRoutine(null);
    setTitle('School morning');
    setAssignedToUid(assignableMembers[0]?.uid || '');
    setTimeOfDay('morning');
    setWeekdays([1, 2, 3, 4, 5]);
    setItemsText('Wake up\nBrush your teeth\nGet dressed\nMake your bed\nPack your backpack');
    setEditorVisible(true);
  };

  const openEdit = (routine: Routine) => {
    setEditingRoutine(routine);
    setTitle(routine.title);
    setAssignedToUid(routine.assignedToUid);
    setTimeOfDay(routine.timeOfDay);
    setWeekdays(routine.weekdays);
    setItemsText(routine.items.map((item) => item.label).join('\n'));
    setEditorVisible(true);
  };

  const toggleWeekday = (weekday: Weekday) => {
    setWeekdays((current) => current.includes(weekday)
      ? current.filter((value) => value !== weekday)
      : [...current, weekday].sort());
  };

  const saveRoutine = async () => {
    const trimmedTitle = title.trim();
    const member = assignableMembers.find((candidate) => candidate.uid === assignedToUid);
    const items = buildItems(itemsText, editingRoutine?.items);
    if (!trimmedTitle || !member || !weekdays.length || !items.length) {
      Alert.alert('Routine Needs More Detail', 'Add a title, child, at least one day, and at least one checklist item.');
      return;
    }

    setSaving(true);
    try {
      const routineData = {
        title: trimmedTitle,
        familyCode: profile.familyCode,
        assignedToUid: member.uid,
        assignedToName: member.displayName,
        timeOfDay,
        weekdays,
        items,
        active: true,
        updatedAt: serverTimestamp(),
      };
      if (editingRoutine) {
        await updateDoc(doc(collection(db, 'routines'), editingRoutine.id), routineData);
      } else {
        await addDoc(collection(db, 'routines'), {
          ...routineData,
          createdAt: serverTimestamp(),
          createdByUid: profile.uid,
          createdByName: profile.displayName,
        });
      }
      setEditorVisible(false);
    } catch (error) {
      console.error('Failed to save routine', error);
      Alert.alert('Could Not Save Routine', 'Check your connection and try again.');
    } finally {
      setSaving(false);
    }
  };

  const removeRoutine = (routine: Routine) => {
    Alert.alert('Delete Routine?', `${routine.title} will no longer appear on ${routine.assignedToName}'s checklist.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            await deleteDoc(doc(collection(db, 'routines'), routine.id));
          } catch (error) {
            console.error('Failed to delete routine', error);
            Alert.alert('Could Not Delete Routine', 'Check your connection and try again.');
          }
        },
      },
    ]);
  };

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <View style={styles.headerCopy}>
          <Text style={styles.title}>Daily routines</Text>
          <Text style={styles.subtitle}>Simple habits reset automatically each day.</Text>
        </View>
        {profile.role === 'parent' ? (
          <TouchableOpacity accessibilityRole="button" style={styles.addButton} onPress={openCreate}>
            <Ionicons name="add" size={20} color={colors.white} />
            <Text style={styles.addButtonText}>New routine</Text>
          </TouchableOpacity>
        ) : null}
      </View>

      {routines.length ? routines.map((routine) => (
        <View key={routine.id} style={styles.card}>
          <View style={styles.cardHeader}>
            <Avatar uid={routine.assignedToUid} name={routine.assignedToName} size={40} />
            <View style={styles.cardTitleWrap}>
              <View style={styles.periodPill}>
                <Text style={styles.period}>{ROUTINE_TIME_LABELS[routine.timeOfDay]}</Text>
              </View>
              <Text style={styles.cardTitle}>{routine.title}</Text>
              <Text style={styles.cardMeta}>{routine.assignedToName} · {weekdaySummary(routine.weekdays)}</Text>
            </View>
            {profile.role === 'parent' ? (
              <View style={styles.actions}>
                <TouchableOpacity accessibilityLabel={`Edit ${routine.title}`} accessibilityRole="button" style={styles.iconButton} onPress={() => openEdit(routine)}>
                  <Ionicons name="pencil" size={18} color={colors.primaryDark} />
                </TouchableOpacity>
                <TouchableOpacity accessibilityLabel={`Delete ${routine.title}`} accessibilityRole="button" style={styles.iconButton} onPress={() => removeRoutine(routine)}>
                  <Ionicons name="trash-outline" size={18} color={colors.redo} />
                </TouchableOpacity>
              </View>
            ) : null}
          </View>
          <View style={styles.itemsPreview}>
            {routine.items.map((item) => (
              <View key={item.id} style={styles.previewRow}>
                <View style={styles.previewCheckbox} />
                <Text style={styles.previewLabel}>{item.label}</Text>
              </View>
            ))}
          </View>
        </View>
      )) : (
        <View style={styles.emptyCard}>
          <Ionicons name="sunny" size={34} color={colors.points} />
          <Text style={styles.emptyTitle}>No routines yet</Text>
          <Text style={styles.emptyText}>{profile.role === 'parent' ? 'Create a morning, after-school, evening, or bedtime checklist.' : 'A parent can add a routine for you.'}</Text>
        </View>
      )}

      <Modal animationType="slide" transparent visible={editorVisible} onRequestClose={() => setEditorVisible(false)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalSheet}>
            <ScrollView contentContainerStyle={[styles.modalContent, { paddingBottom: 42 + insets.bottom }]} keyboardShouldPersistTaps="handled">
              <View style={styles.modalHeader}>
                <Text style={styles.modalTitle}>{editingRoutine ? 'Edit routine' : 'New routine'}</Text>
                <TouchableOpacity accessibilityLabel="Close routine editor" accessibilityRole="button" onPress={() => setEditorVisible(false)}>
                  <Ionicons name="close" size={26} color={colors.inkMuted} />
                </TouchableOpacity>
              </View>

              <Text style={styles.label}>Routine name</Text>
              <TextInput style={styles.input} value={title} onChangeText={setTitle} placeholder="School morning" placeholderTextColor={placeholderColor} maxLength={80} />

              <Text style={styles.label}>For</Text>
              <View style={styles.chipRow}>
                {assignableMembers.map((member) => (
                  <TouchableOpacity key={member.uid} accessibilityRole="button" accessibilityState={{ selected: assignedToUid === member.uid }} style={[styles.chip, assignedToUid === member.uid && styles.chipSelected]} onPress={() => setAssignedToUid(member.uid)}>
                    <Text style={[styles.chipText, assignedToUid === member.uid && styles.chipTextSelected]}>{member.displayName}</Text>
                  </TouchableOpacity>
                ))}
              </View>

              <Text style={styles.label}>Time of day</Text>
              <View style={styles.chipRow}>
                {TIME_OPTIONS.map((option) => (
                  <TouchableOpacity key={option} accessibilityRole="button" accessibilityState={{ selected: timeOfDay === option }} style={[styles.chip, timeOfDay === option && styles.chipSelected]} onPress={() => setTimeOfDay(option)}>
                    <Text style={[styles.chipText, timeOfDay === option && styles.chipTextSelected]}>{ROUTINE_TIME_LABELS[option]}</Text>
                  </TouchableOpacity>
                ))}
              </View>

              <Text style={styles.label}>Days</Text>
              <View style={styles.dayRow}>
                {WEEKDAY_LABELS.map((day) => {
                  const selected = weekdays.includes(day.value);
                  return (
                    <TouchableOpacity key={day.value} accessibilityLabel={day.label} accessibilityRole="button" accessibilityState={{ selected }} style={[styles.dayChip, selected && styles.dayChipSelected]} onPress={() => toggleWeekday(day.value)}>
                      <Text style={[styles.dayText, selected && styles.dayTextSelected]}>{day.short}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              <Text style={styles.label}>Checklist items</Text>
              <Text style={styles.helper}>Enter one item per line. These reset every day.</Text>
              <TextInput style={[styles.input, styles.multiline]} value={itemsText} onChangeText={setItemsText} multiline textAlignVertical="top" placeholder={'Wake up\nBrush your teeth\nMake your bed'} placeholderTextColor={placeholderColor} />

              <TouchableOpacity accessibilityRole="button" disabled={saving} style={[styles.saveButton, saving && styles.disabled]} onPress={() => void saveRoutine()}>
                <Text style={styles.saveButtonText}>{saving ? 'Saving…' : editingRoutine ? 'Save changes' : 'Create routine'}</Text>
              </TouchableOpacity>
            </ScrollView>
          </View>
        </View>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  container: { width: '100%' },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 18 },
  headerCopy: { flex: 1, minWidth: 0, paddingRight: 12 },
  title: text.screenTitle,
  subtitle: { ...text.meta, fontSize: 14, lineHeight: 20, marginTop: 2 },
  addButton: { flexShrink: 0, flexDirection: 'row', alignItems: 'center', backgroundColor: colors.primary, borderRadius: 16, minHeight: 46, paddingHorizontal: 14 },
  addButtonText: { color: colors.white, fontSize: 15, fontFamily: fonts.bodyHeavy, marginLeft: 4 },
  card: { backgroundColor: colors.surface, borderRadius: radii.lg, padding: 16, marginBottom: 12, ...cardShadow },
  cardHeader: { flexDirection: 'row', alignItems: 'flex-start' },
  cardTitleWrap: { flex: 1, marginLeft: 12 },
  periodPill: { alignSelf: 'flex-start', backgroundColor: colors.bountySoft, borderRadius: radii.pill, paddingHorizontal: 9, paddingVertical: 2 },
  period: { fontFamily: fonts.bodyHeavy, color: colors.bountyInk, fontSize: 11, letterSpacing: 0.6, textTransform: 'uppercase' },
  cardTitle: { fontFamily: fonts.display, color: colors.ink, fontSize: 20, marginTop: 4 },
  cardMeta: { ...text.meta, marginTop: 2 },
  actions: { flexDirection: 'row', marginLeft: 8 },
  iconButton: { width: 40, height: 40, borderRadius: 12, backgroundColor: colors.ground, alignItems: 'center', justifyContent: 'center', marginLeft: 6 },
  itemsPreview: { borderTopWidth: 1, borderTopColor: colors.line, marginTop: 14, paddingTop: 8 },
  previewRow: { flexDirection: 'row', alignItems: 'center', minHeight: 32 },
  previewCheckbox: { width: 20, height: 20, borderRadius: 7, borderWidth: 2, borderColor: colors.line, backgroundColor: colors.ground, marginRight: 10 },
  previewLabel: { fontFamily: fonts.bodyBold, color: colors.ink, fontSize: 15 },
  emptyCard: { alignItems: 'center', backgroundColor: colors.surface, borderRadius: radii.lg, padding: 30, ...cardShadow },
  emptyTitle: { ...text.sectionTitle, marginTop: 10 },
  emptyText: { ...text.meta, fontSize: 14, textAlign: 'center', lineHeight: 20, marginTop: 4, maxWidth: 360 },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(27,27,58,0.45)', justifyContent: 'flex-end' },
  modalSheet: { maxHeight: '92%', backgroundColor: colors.surface, borderTopLeftRadius: 28, borderTopRightRadius: 28 },
  modalContent: { padding: 22, paddingBottom: 42 },
  modalHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 },
  modalTitle: text.screenTitle,
  label: { ...text.label, marginTop: 16 },
  helper: { ...text.meta, fontSize: 12, marginTop: -4, marginBottom: 8 },
  input: field,
  multiline: { minHeight: 140 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -4 },
  chip: { borderRadius: radii.pill, backgroundColor: colors.ground, borderWidth: 2, borderColor: colors.line, minHeight: 40, justifyContent: 'center', paddingHorizontal: 13, margin: 4 },
  chipSelected: { backgroundColor: colors.primarySoft, borderColor: colors.primary },
  chipText: { fontFamily: fonts.bodyHeavy, color: colors.inkMuted, fontSize: 14 },
  chipTextSelected: { color: colors.primaryDark },
  dayRow: { flexDirection: 'row', justifyContent: 'space-between' },
  dayChip: { width: 42, height: 42, borderRadius: 21, backgroundColor: colors.ground, borderWidth: 2, borderColor: colors.line, alignItems: 'center', justifyContent: 'center' },
  dayChipSelected: { backgroundColor: colors.primary, borderColor: colors.primary },
  dayText: { fontFamily: fonts.bodyHeavy, color: colors.inkMuted },
  dayTextSelected: { color: colors.white },
  saveButton: { backgroundColor: colors.primary, borderRadius: 16, alignItems: 'center', justifyContent: 'center', minHeight: 52, marginTop: 24 },
  saveButtonText: { color: colors.white, fontSize: 18, fontFamily: fonts.displayBold },
  disabled: { opacity: 0.55 },
});
