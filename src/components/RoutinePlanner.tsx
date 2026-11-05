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
            <Ionicons name="add" size={18} color="#FFFFFF" />
            <Text style={styles.addButtonText}>New routine</Text>
          </TouchableOpacity>
        ) : null}
      </View>

      {routines.length ? routines.map((routine) => (
        <View key={routine.id} style={styles.card}>
          <View style={styles.cardHeader}>
            <View style={styles.cardTitleWrap}>
              <Text style={styles.period}>{ROUTINE_TIME_LABELS[routine.timeOfDay]}</Text>
              <Text style={styles.cardTitle}>{routine.title}</Text>
              <Text style={styles.cardMeta}>{routine.assignedToName} · {weekdaySummary(routine.weekdays)}</Text>
            </View>
            {profile.role === 'parent' ? (
              <View style={styles.actions}>
                <TouchableOpacity accessibilityLabel={`Edit ${routine.title}`} accessibilityRole="button" style={styles.iconButton} onPress={() => openEdit(routine)}>
                  <Ionicons name="pencil-outline" size={18} color="#2563EB" />
                </TouchableOpacity>
                <TouchableOpacity accessibilityLabel={`Delete ${routine.title}`} accessibilityRole="button" style={styles.iconButton} onPress={() => removeRoutine(routine)}>
                  <Ionicons name="trash-outline" size={18} color="#DC2626" />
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
          <Ionicons name="sunny-outline" size={32} color="#94A3B8" />
          <Text style={styles.emptyTitle}>No routines yet</Text>
          <Text style={styles.emptyText}>{profile.role === 'parent' ? 'Create a morning, after-school, evening, or bedtime checklist.' : 'A parent can add a routine for you.'}</Text>
        </View>
      )}

      <Modal animationType="slide" transparent visible={editorVisible} onRequestClose={() => setEditorVisible(false)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalSheet}>
            <ScrollView contentContainerStyle={styles.modalContent} keyboardShouldPersistTaps="handled">
              <View style={styles.modalHeader}>
                <Text style={styles.modalTitle}>{editingRoutine ? 'Edit routine' : 'New routine'}</Text>
                <TouchableOpacity accessibilityLabel="Close routine editor" accessibilityRole="button" onPress={() => setEditorVisible(false)}>
                  <Ionicons name="close" size={26} color="#475569" />
                </TouchableOpacity>
              </View>

              <Text style={styles.label}>Routine name</Text>
              <TextInput style={styles.input} value={title} onChangeText={setTitle} placeholder="School morning" maxLength={80} />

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
              <TextInput style={[styles.input, styles.multiline]} value={itemsText} onChangeText={setItemsText} multiline textAlignVertical="top" placeholder={'Wake up\nBrush your teeth\nMake your bed'} />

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
  headerCopy: { flex: 1, paddingRight: 12 },
  title: { color: '#0F172A', fontSize: 24, fontWeight: '800' },
  subtitle: { color: '#64748B', fontSize: 14, lineHeight: 20, marginTop: 4 },
  addButton: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#2563EB', borderRadius: 11, paddingVertical: 11, paddingHorizontal: 14 },
  addButtonText: { color: '#FFFFFF', fontSize: 13, fontWeight: '800', marginLeft: 5 },
  card: { backgroundColor: '#FFFFFF', borderRadius: 16, borderWidth: 1, borderColor: '#E2E8F0', padding: 17, marginBottom: 12 },
  cardHeader: { flexDirection: 'row', justifyContent: 'space-between' },
  cardTitleWrap: { flex: 1 },
  period: { color: '#7C3AED', fontSize: 10, fontWeight: '800', letterSpacing: 0.8, textTransform: 'uppercase' },
  cardTitle: { color: '#0F172A', fontSize: 18, fontWeight: '800', marginTop: 3 },
  cardMeta: { color: '#64748B', fontSize: 12, marginTop: 4 },
  actions: { flexDirection: 'row', marginLeft: 12 },
  iconButton: { width: 38, height: 38, borderRadius: 10, backgroundColor: '#F8FAFC', alignItems: 'center', justifyContent: 'center', marginLeft: 6 },
  itemsPreview: { borderTopWidth: 1, borderTopColor: '#F1F5F9', marginTop: 14, paddingTop: 9 },
  previewRow: { flexDirection: 'row', alignItems: 'center', minHeight: 30 },
  previewCheckbox: { width: 16, height: 16, borderRadius: 5, borderWidth: 1.5, borderColor: '#CBD5E1', marginRight: 9 },
  previewLabel: { color: '#475569', fontSize: 14 },
  emptyCard: { alignItems: 'center', backgroundColor: '#FFFFFF', borderRadius: 16, borderWidth: 1, borderColor: '#E2E8F0', padding: 30 },
  emptyTitle: { color: '#0F172A', fontSize: 18, fontWeight: '800', marginTop: 10 },
  emptyText: { color: '#64748B', textAlign: 'center', lineHeight: 20, marginTop: 5, maxWidth: 360 },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(15,23,42,0.45)', justifyContent: 'flex-end' },
  modalSheet: { maxHeight: '92%', backgroundColor: '#FFFFFF', borderTopLeftRadius: 24, borderTopRightRadius: 24 },
  modalContent: { padding: 22, paddingBottom: 42 },
  modalHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 18 },
  modalTitle: { color: '#0F172A', fontSize: 23, fontWeight: '800' },
  label: { color: '#334155', fontSize: 13, fontWeight: '800', marginTop: 15, marginBottom: 7 },
  helper: { color: '#94A3B8', fontSize: 12, marginTop: -3, marginBottom: 8 },
  input: { borderWidth: 1, borderColor: '#CBD5E1', borderRadius: 11, backgroundColor: '#FFFFFF', color: '#0F172A', fontSize: 15, paddingHorizontal: 13, paddingVertical: 12 },
  multiline: { minHeight: 140 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -4 },
  chip: { borderRadius: 999, backgroundColor: '#F1F5F9', borderWidth: 1, borderColor: '#E2E8F0', paddingVertical: 8, paddingHorizontal: 12, margin: 4 },
  chipSelected: { backgroundColor: '#EFF6FF', borderColor: '#2563EB' },
  chipText: { color: '#475569', fontSize: 13, fontWeight: '700' },
  chipTextSelected: { color: '#1D4ED8' },
  dayRow: { flexDirection: 'row', justifyContent: 'space-between' },
  dayChip: { width: 38, height: 38, borderRadius: 19, backgroundColor: '#F1F5F9', alignItems: 'center', justifyContent: 'center' },
  dayChipSelected: { backgroundColor: '#2563EB' },
  dayText: { color: '#64748B', fontWeight: '800' },
  dayTextSelected: { color: '#FFFFFF' },
  saveButton: { backgroundColor: '#2563EB', borderRadius: 12, alignItems: 'center', paddingVertical: 14, marginTop: 24 },
  saveButtonText: { color: '#FFFFFF', fontSize: 15, fontWeight: '800' },
  disabled: { opacity: 0.55 },
});
