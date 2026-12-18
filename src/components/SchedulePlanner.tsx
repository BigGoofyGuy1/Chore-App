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

import { db, timestampFromDate } from '../firebase';
import { CalendarEvent, CalendarRepeat, Profile } from '../types';
import { toDate } from '../utils/date';
import { dateKey, startOfWeek } from '../utils/schedule';
import {
  addDays,
  CalendarOccurrence,
  EVENT_CATEGORY_COLORS,
  eventOccurrencesBetween,
  formatEventTime,
  parseLocalDateTime,
  startOfDay,
  startOfMonthGrid,
} from '../utils/planner';
import { cardShadow, colors, field, fonts, placeholderColor, radii, text } from '../theme';

type CalendarView = 'day' | 'week' | 'month';

interface SchedulePlannerProps {
  profile: Profile;
  familyMembers: Profile[];
  events: CalendarEvent[];
}

interface EventCardProps {
  occurrence: CalendarOccurrence;
  familyMembers: Profile[];
  canEdit: boolean;
  onEdit: (event: CalendarEvent) => void;
  onDelete: (event: CalendarEvent) => void;
}

const VIEW_OPTIONS: Array<{ value: CalendarView; label: string }> = [
  { value: 'day', label: 'Day' },
  { value: 'week', label: 'Week' },
  { value: 'month', label: 'Month' },
];

const REPEAT_OPTIONS: Array<{ value: CalendarRepeat; label: string }> = [
  { value: 'none', label: 'Does not repeat' },
  { value: 'daily', label: 'Daily' },
  { value: 'weekly', label: 'Weekly' },
  { value: 'monthly', label: 'Monthly' },
];

const CATEGORY_OPTIONS = ['activity', 'school', 'sports', 'appointment', 'family', 'other'];

const inputDate = (value: Date) => dateKey(value);
const inputTime = (value: Date) => `${String(value.getHours()).padStart(2, '0')}:${String(value.getMinutes()).padStart(2, '0')}`;

const EventCard: React.FC<EventCardProps> = ({ occurrence, familyMembers, canEdit, onEdit, onDelete }) => {
  const { event } = occurrence;
  const color = EVENT_CATEGORY_COLORS[event.category] || EVENT_CATEGORY_COLORS.other;
  const assignedNames = event.assignedToUids.length
    ? familyMembers.filter((member) => event.assignedToUids.includes(member.uid)).map((member) => member.displayName).join(', ')
    : 'Everyone';

  return (
    <View style={styles.eventCard}>
      <View style={[styles.eventStripe, { backgroundColor: color }]} />
      <View style={styles.eventCardCopy}>
        <Text style={styles.eventTime}>{formatEventTime(occurrence)}{event.repeat !== 'none' ? ` · ${event.repeat}` : ''}</Text>
        <Text style={styles.eventTitle}>{event.title}</Text>
        <Text style={styles.eventMeta}>{assignedNames}{event.location ? ` · ${event.location}` : ''}</Text>
        {event.notes ? <Text style={styles.eventNotes}>{event.notes}</Text> : null}
      </View>
      {canEdit ? (
        <View style={styles.eventActions}>
          <TouchableOpacity accessibilityLabel={`Edit ${event.title}`} accessibilityRole="button" style={styles.iconButton} onPress={() => onEdit(event)}>
            <Ionicons name="pencil" size={17} color={colors.primaryDark} />
          </TouchableOpacity>
          <TouchableOpacity accessibilityLabel={`Delete ${event.title}`} accessibilityRole="button" style={styles.iconButton} onPress={() => onDelete(event)}>
            <Ionicons name="trash-outline" size={17} color={colors.redo} />
          </TouchableOpacity>
        </View>
      ) : null}
    </View>
  );
};

export const SchedulePlanner: React.FC<SchedulePlannerProps> = ({ profile, familyMembers, events }) => {
  const insets = useSafeAreaInsets();
  const [view, setView] = useState<CalendarView>('week');
  const [anchorDate, setAnchorDate] = useState(() => new Date());
  const [editorVisible, setEditorVisible] = useState(false);
  const [editingEvent, setEditingEvent] = useState<CalendarEvent | null>(null);
  const [title, setTitle] = useState('');
  const [eventDate, setEventDate] = useState(inputDate(new Date()));
  const [startTime, setStartTime] = useState('17:00');
  const [endTime, setEndTime] = useState('18:00');
  const [allDay, setAllDay] = useState(false);
  const [repeat, setRepeat] = useState<CalendarRepeat>('none');
  const [category, setCategory] = useState('activity');
  const [assignedToUids, setAssignedToUids] = useState<string[]>([]);
  const [location, setLocation] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  const range = useMemo(() => {
    if (view === 'day') {
      const start = startOfDay(anchorDate);
      return { start, end: addDays(start, 1) };
    }
    if (view === 'week') {
      const start = startOfWeek(anchorDate);
      return { start, end: addDays(start, 7) };
    }
    const start = startOfMonthGrid(anchorDate);
    return { start, end: addDays(start, 42) };
  }, [anchorDate, view]);

  const visibleOccurrences = useMemo(
    () => events
      .flatMap((event) => eventOccurrencesBetween(event, range.start, range.end))
      .sort((left, right) => left.start.getTime() - right.start.getTime()),
    [events, range.end, range.start]
  );
  const occurrencesByDay = useMemo(() => {
    const result = new Map<string, CalendarOccurrence[]>();
    visibleOccurrences.forEach((occurrence) => {
      const key = dateKey(occurrence.start);
      result.set(key, [...(result.get(key) || []), occurrence]);
    });
    return result;
  }, [visibleOccurrences]);

  const rangeTitle = view === 'day'
    ? anchorDate.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })
    : view === 'week'
      ? `${range.start.toLocaleDateString([], { month: 'short', day: 'numeric' })} – ${addDays(range.end, -1).toLocaleDateString([], { month: 'short', day: 'numeric' })}`
      : anchorDate.toLocaleDateString([], { month: 'long', year: 'numeric' });

  const moveRange = (direction: number) => {
    setAnchorDate((current) => {
      const next = new Date(current.getTime());
      if (view === 'day') next.setDate(next.getDate() + direction);
      else if (view === 'week') next.setDate(next.getDate() + direction * 7);
      else next.setMonth(next.getMonth() + direction, 1);
      return next;
    });
  };

  const openCreate = (date = anchorDate) => {
    setEditingEvent(null);
    setTitle('');
    setEventDate(inputDate(date));
    setStartTime('17:00');
    setEndTime('18:00');
    setAllDay(false);
    setRepeat('none');
    setCategory('activity');
    setAssignedToUids([]);
    setLocation('');
    setNotes('');
    setEditorVisible(true);
  };

  const openEdit = (event: CalendarEvent) => {
    const start = toDate(event.startAt) || new Date();
    const end = toDate(event.endAt) || new Date(start.getTime() + 60 * 60 * 1000);
    setEditingEvent(event);
    setTitle(event.title);
    setEventDate(inputDate(start));
    setStartTime(inputTime(start));
    setEndTime(inputTime(end));
    setAllDay(event.allDay);
    setRepeat(event.repeat);
    setCategory(event.category || 'other');
    setAssignedToUids(event.assignedToUids || []);
    setLocation(event.location || '');
    setNotes(event.notes || '');
    setEditorVisible(true);
  };

  const toggleAssignee = (uid: string) => {
    setAssignedToUids((current) => current.includes(uid)
      ? current.filter((value) => value !== uid)
      : [...current, uid]);
  };

  const saveEvent = async () => {
    const trimmedTitle = title.trim();
    const start = parseLocalDateTime(eventDate, allDay ? '00:00' : startTime);
    const end = parseLocalDateTime(eventDate, allDay ? '23:59' : endTime);
    if (!trimmedTitle || !start || !end || end <= start) {
      Alert.alert('Check Event Details', 'Add a title and use a valid date and time. The end time must be after the start time.');
      return;
    }

    setSaving(true);
    try {
      const eventData = {
        title: trimmedTitle,
        familyCode: profile.familyCode,
        startAt: timestampFromDate(start),
        endAt: timestampFromDate(end),
        allDay,
        repeat,
        assignedToUids,
        category,
        location: location.trim(),
        notes: notes.trim(),
        updatedAt: serverTimestamp(),
      };
      if (editingEvent) {
        await updateDoc(doc(collection(db, 'calendarEvents'), editingEvent.id), eventData);
      } else {
        await addDoc(collection(db, 'calendarEvents'), {
          ...eventData,
          createdAt: serverTimestamp(),
          createdByUid: profile.uid,
          createdByName: profile.displayName,
        });
      }
      setEditorVisible(false);
    } catch (error) {
      console.error('Failed to save calendar event', error);
      Alert.alert('Could Not Save Event', 'Check your connection and try again.');
    } finally {
      setSaving(false);
    }
  };

  const removeEvent = (event: CalendarEvent) => {
    Alert.alert('Delete Event?', event.repeat === 'none' ? event.title : `This deletes every occurrence of ${event.title}.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            await deleteDoc(doc(collection(db, 'calendarEvents'), event.id));
          } catch (error) {
            console.error('Failed to delete event', error);
            Alert.alert('Could Not Delete Event', 'Check your connection and try again.');
          }
        },
      },
    ]);
  };

  const renderDayEvents = (date: Date, showHeading = false) => {
    const dayEvents = occurrencesByDay.get(dateKey(date)) || [];
    // In week view a free day is one short line, so the days with plans stand out.
    if (showHeading && !dayEvents.length) {
      return (
        <View key={dateKey(date)} style={styles.emptyDayRow}>
          <Text style={styles.emptyDayName}>{date.toLocaleDateString([], { weekday: 'long' })}</Text>
          <Text style={styles.emptyDayDate}>{date.toLocaleDateString([], { month: 'short', day: 'numeric' })}</Text>
          <Text style={styles.emptyDayText}>Free</Text>
        </View>
      );
    }
    return (
      <View key={dateKey(date)} style={showHeading ? styles.daySection : undefined}>
        {showHeading ? (
          <View style={styles.dayHeading}>
            <Text style={styles.dayHeadingName}>{date.toLocaleDateString([], { weekday: 'long' })}</Text>
            <Text style={styles.dayHeadingDate}>{date.toLocaleDateString([], { month: 'short', day: 'numeric' })}</Text>
          </View>
        ) : null}
        {dayEvents.length ? dayEvents.map((occurrence) => (
          <EventCard key={occurrence.key} occurrence={occurrence} familyMembers={familyMembers} canEdit={profile.role === 'parent'} onEdit={openEdit} onDelete={removeEvent} />
        )) : <Text style={styles.noEvents}>{showHeading ? 'Nothing scheduled' : 'Nothing scheduled for this day.'}</Text>}
      </View>
    );
  };

  return (
    <View style={styles.container}>
      <View style={styles.topRow}>
        <View style={styles.topCopy}>
          <Text style={styles.title}>Family schedule</Text>
          <Text style={styles.subtitle}>Practices, games, school events, and appointments.</Text>
        </View>
        {profile.role === 'parent' ? (
          <TouchableOpacity accessibilityRole="button" style={styles.addButton} onPress={() => openCreate()}>
            <Ionicons name="add" size={20} color={colors.white} />
            <Text style={styles.addButtonText}>New event</Text>
          </TouchableOpacity>
        ) : null}
      </View>

      <View style={styles.viewSwitch}>
        {VIEW_OPTIONS.map((option) => (
          <TouchableOpacity key={option.value} accessibilityRole="button" accessibilityState={{ selected: view === option.value }} style={[styles.viewOption, view === option.value && styles.viewOptionSelected]} onPress={() => setView(option.value)}>
            <Text style={[styles.viewOptionText, view === option.value && styles.viewOptionTextSelected]}>{option.label}</Text>
          </TouchableOpacity>
        ))}
      </View>

      <View style={styles.rangeHeader}>
        <TouchableOpacity accessibilityLabel="Previous date range" accessibilityRole="button" style={styles.rangeButton} onPress={() => moveRange(-1)}><Ionicons name="chevron-back" size={22} color={colors.primaryDark} /></TouchableOpacity>
        <TouchableOpacity accessibilityRole="button" style={styles.rangeCenter} onPress={() => setAnchorDate(new Date())}>
          <Text style={styles.rangeTitle}>{rangeTitle}</Text>
          <Text style={styles.todayLink}>Jump to today</Text>
        </TouchableOpacity>
        <TouchableOpacity accessibilityLabel="Next date range" accessibilityRole="button" style={styles.rangeButton} onPress={() => moveRange(1)}><Ionicons name="chevron-forward" size={22} color={colors.primaryDark} /></TouchableOpacity>
      </View>

      {view === 'day' ? renderDayEvents(anchorDate) : null}
      {view === 'week' ? Array.from({ length: 7 }, (_, index) => renderDayEvents(addDays(range.start, index), true)) : null}
      {view === 'month' ? (
        <View style={styles.monthGrid}>
          {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((label, index) => <Text key={`${label}-${index}`} style={styles.monthWeekday}>{label}</Text>)}
          {Array.from({ length: 42 }, (_, index) => {
            const date = addDays(range.start, index);
            const dayEvents = occurrencesByDay.get(dateKey(date)) || [];
            const inMonth = date.getMonth() === anchorDate.getMonth();
            const isToday = dateKey(date) === dateKey(new Date());
            return (
              <TouchableOpacity key={dateKey(date)} accessibilityLabel={`${date.toLocaleDateString()}, ${dayEvents.length} events`} accessibilityRole="button" style={[styles.monthCell, !inMonth && styles.monthCellMuted]} onPress={() => { setAnchorDate(date); setView('day'); }} onLongPress={profile.role === 'parent' ? () => openCreate(date) : undefined}>
                <View style={[styles.monthNumberWrap, isToday && styles.monthNumberToday]}>
                  <Text style={[styles.monthNumber, !inMonth && styles.monthNumberMuted, isToday && styles.monthNumberTodayText]}>{date.getDate()}</Text>
                </View>
                <View style={styles.monthDots}>
                  {dayEvents.slice(0, 3).map((occurrence) => <View key={occurrence.key} style={[styles.monthDot, { backgroundColor: EVENT_CATEGORY_COLORS[occurrence.event.category] || EVENT_CATEGORY_COLORS.other }]} />)}
                </View>
              </TouchableOpacity>
            );
          })}
        </View>
      ) : null}

      <Modal animationType="slide" transparent visible={editorVisible} onRequestClose={() => setEditorVisible(false)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalSheet}>
            <ScrollView contentContainerStyle={[styles.modalContent, { paddingBottom: 42 + insets.bottom }]} keyboardShouldPersistTaps="handled">
              <View style={styles.modalHeader}>
                <Text style={styles.modalTitle}>{editingEvent ? 'Edit event' : 'New event'}</Text>
                <TouchableOpacity accessibilityLabel="Close event editor" accessibilityRole="button" onPress={() => setEditorVisible(false)}><Ionicons name="close" size={26} color={colors.inkMuted} /></TouchableOpacity>
              </View>

              <Text style={styles.label}>Event title</Text>
              <TextInput style={styles.input} value={title} onChangeText={setTitle} placeholder="Band practice" placeholderTextColor={placeholderColor} maxLength={120} />

              <Text style={styles.label}>Date</Text>
              <TextInput accessibilityHint="Use year-month-day format" style={styles.input} value={eventDate} onChangeText={setEventDate} placeholder="2026-09-28" placeholderTextColor={placeholderColor} autoCapitalize="none" />

              <TouchableOpacity accessibilityRole="checkbox" accessibilityState={{ checked: allDay }} style={styles.checkRow} onPress={() => setAllDay((current) => !current)}>
                <View style={[styles.checkbox, allDay && styles.checkboxChecked]}>{allDay ? <Ionicons name="checkmark" size={15} color={colors.white} /> : null}</View>
                <Text style={styles.checkLabel}>All-day event</Text>
              </TouchableOpacity>

              {!allDay ? (
                <View style={styles.timeRow}>
                  <View style={styles.timeField}><Text style={styles.label}>Starts</Text><TextInput style={styles.input} value={startTime} onChangeText={setStartTime} placeholder="17:00" /></View>
                  <View style={styles.timeSpacer} />
                  <View style={styles.timeField}><Text style={styles.label}>Ends</Text><TextInput style={styles.input} value={endTime} onChangeText={setEndTime} placeholder="18:00" /></View>
                </View>
              ) : null}

              <Text style={styles.label}>Repeats</Text>
              <View style={styles.chipRow}>{REPEAT_OPTIONS.map((option) => <TouchableOpacity key={option.value} accessibilityRole="button" accessibilityState={{ selected: repeat === option.value }} style={[styles.chip, repeat === option.value && styles.chipSelected]} onPress={() => setRepeat(option.value)}><Text style={[styles.chipText, repeat === option.value && styles.chipTextSelected]}>{option.label}</Text></TouchableOpacity>)}</View>

              <Text style={styles.label}>Category</Text>
              <View style={styles.chipRow}>{CATEGORY_OPTIONS.map((option) => <TouchableOpacity key={option} accessibilityRole="button" accessibilityState={{ selected: category === option }} style={[styles.chip, category === option && styles.chipSelected]} onPress={() => setCategory(option)}><View style={[styles.categoryDot, { backgroundColor: EVENT_CATEGORY_COLORS[option] }]} /><Text style={[styles.chipText, category === option && styles.chipTextSelected]}>{option.charAt(0).toUpperCase() + option.slice(1)}</Text></TouchableOpacity>)}</View>

              <Text style={styles.label}>Who is this for?</Text>
              <Text style={styles.helper}>Leave everyone unselected to show this as a family event.</Text>
              <View style={styles.chipRow}>{familyMembers.map((member) => { const selected = assignedToUids.includes(member.uid); return <TouchableOpacity key={member.uid} accessibilityRole="button" accessibilityState={{ selected }} style={[styles.chip, selected && styles.chipSelected]} onPress={() => toggleAssignee(member.uid)}><Text style={[styles.chipText, selected && styles.chipTextSelected]}>{member.displayName}</Text></TouchableOpacity>; })}</View>

              <Text style={styles.label}>Location</Text>
              <TextInput style={styles.input} value={location} onChangeText={setLocation} placeholder="School gym" placeholderTextColor={placeholderColor} maxLength={160} />
              <Text style={styles.label}>Notes</Text>
              <TextInput style={[styles.input, styles.notesInput]} value={notes} onChangeText={setNotes} placeholder="Bring uniform and water bottle" placeholderTextColor={placeholderColor} multiline textAlignVertical="top" maxLength={500} />

              <TouchableOpacity accessibilityRole="button" disabled={saving} style={[styles.saveButton, saving && styles.disabled]} onPress={() => void saveEvent()}><Text style={styles.saveButtonText}>{saving ? 'Saving…' : editingEvent ? 'Save changes' : 'Create event'}</Text></TouchableOpacity>
            </ScrollView>
          </View>
        </View>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  container: { width: '100%' },
  topRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  topCopy: { flex: 1, minWidth: 0 },
  title: text.screenTitle,
  subtitle: { ...text.meta, fontSize: 14, marginTop: 2 },
  addButton: { flexShrink: 0, flexDirection: 'row', alignItems: 'center', backgroundColor: colors.primary, borderRadius: 16, minHeight: 46, paddingHorizontal: 14, marginLeft: 12 },
  addButtonText: { color: colors.white, fontSize: 15, fontFamily: fonts.bodyHeavy, marginLeft: 4 },
  viewSwitch: { flexDirection: 'row', alignSelf: 'center', backgroundColor: colors.surface, borderRadius: radii.pill, padding: 4, marginTop: 18, ...cardShadow },
  viewOption: { borderRadius: radii.pill, minHeight: 38, justifyContent: 'center', paddingHorizontal: 20 },
  viewOptionSelected: { backgroundColor: colors.primarySoft },
  viewOptionText: { color: colors.inkMuted, fontSize: 14, fontFamily: fonts.bodyHeavy },
  viewOptionTextSelected: { color: colors.primaryDark },
  rangeHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginVertical: 18 },
  rangeCenter: { flex: 1, marginHorizontal: 8, alignItems: 'center' },
  rangeButton: { flexShrink: 0, width: 44, height: 44, borderRadius: 14, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center', ...cardShadow },
  rangeTitle: { fontFamily: fonts.display, color: colors.ink, fontSize: 19, textAlign: 'center' },
  todayLink: { color: colors.primaryDark, fontSize: 12, fontFamily: fonts.bodyHeavy, textAlign: 'center', marginTop: 1 },
  daySection: { marginBottom: 16 },
  emptyDayRow: { flexDirection: 'row', alignItems: 'baseline', paddingVertical: 8, marginBottom: 8, borderBottomWidth: 1, borderBottomColor: colors.line },
  emptyDayName: { fontFamily: fonts.display, color: colors.inkMuted, fontSize: 16, marginRight: 8 },
  emptyDayDate: { ...text.meta, fontSize: 13, flex: 1 },
  emptyDayText: { ...text.meta, fontSize: 13, color: colors.inkFaint },
  dayHeading: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 8 },
  dayHeadingName: { fontFamily: fonts.display, color: colors.ink, fontSize: 18 },
  dayHeadingDate: { ...text.meta, fontSize: 13 },
  noEvents: { ...text.meta, fontStyle: 'italic', backgroundColor: colors.surface, borderRadius: radii.md, padding: 14, marginBottom: 8, opacity: 0.85 },
  eventCard: { flexDirection: 'row', alignItems: 'stretch', backgroundColor: colors.surface, borderRadius: radii.md, marginBottom: 8, minHeight: 84, padding: 10, ...cardShadow },
  eventStripe: { width: 6, borderRadius: 3 },
  eventCardCopy: { flex: 1, paddingVertical: 3, paddingHorizontal: 12 },
  eventTime: { fontFamily: fonts.bodyHeavy, color: colors.inkMuted, fontSize: 12, textTransform: 'capitalize' },
  eventTitle: { fontFamily: fonts.bodyHeavy, color: colors.ink, fontSize: 17, marginTop: 2 },
  eventMeta: { ...text.meta, fontSize: 13, marginTop: 3 },
  eventNotes: { fontFamily: fonts.body, color: colors.inkMuted, fontSize: 13, lineHeight: 18, marginTop: 4 },
  eventActions: { flexDirection: 'row', alignItems: 'flex-start' },
  iconButton: { width: 40, height: 40, borderRadius: 12, backgroundColor: colors.ground, alignItems: 'center', justifyContent: 'center', marginLeft: 6 },
  monthGrid: { flexDirection: 'row', flexWrap: 'wrap', backgroundColor: colors.surface, borderRadius: radii.lg, overflow: 'hidden', ...cardShadow },
  monthWeekday: { width: '14.2857%', fontFamily: fonts.bodyHeavy, color: colors.inkMuted, fontSize: 12, textAlign: 'center', paddingVertical: 9, backgroundColor: colors.primarySoft },
  monthCell: { width: '14.2857%', minHeight: 62, alignItems: 'center', paddingVertical: 6, borderTopWidth: 1, borderColor: colors.line },
  monthCellMuted: { backgroundColor: colors.ground },
  monthNumberWrap: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  monthNumberToday: { backgroundColor: colors.primary },
  monthNumber: { fontFamily: fonts.bodyHeavy, color: colors.ink, fontSize: 13 },
  monthNumberMuted: { color: colors.inkFaint },
  monthNumberTodayText: { color: colors.white },
  monthDots: { flexDirection: 'row', marginTop: 5 },
  monthDot: { width: 6, height: 6, borderRadius: 3, marginHorizontal: 1 },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(27,27,58,0.45)', justifyContent: 'flex-end' },
  modalSheet: { maxHeight: '94%', backgroundColor: colors.surface, borderTopLeftRadius: 28, borderTopRightRadius: 28 },
  modalContent: { padding: 22, paddingBottom: 42 },
  modalHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 },
  modalTitle: text.screenTitle,
  label: { ...text.label, marginTop: 16 },
  helper: { ...text.meta, fontSize: 12, marginTop: -4, marginBottom: 8 },
  input: field,
  timeRow: { flexDirection: 'row' },
  timeField: { flex: 1 },
  timeSpacer: { width: 12 },
  checkRow: { flexDirection: 'row', alignItems: 'center', marginTop: 16, minHeight: 44 },
  checkbox: { width: 26, height: 26, borderRadius: 8, borderWidth: 2, borderColor: colors.line, backgroundColor: colors.ground, alignItems: 'center', justifyContent: 'center', marginRight: 10 },
  checkboxChecked: { backgroundColor: colors.primary, borderColor: colors.primary },
  checkLabel: { fontFamily: fonts.bodyHeavy, color: colors.ink, fontSize: 15 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -4 },
  chip: { flexDirection: 'row', alignItems: 'center', borderRadius: radii.pill, backgroundColor: colors.ground, borderWidth: 2, borderColor: colors.line, minHeight: 40, paddingHorizontal: 13, margin: 4 },
  chipSelected: { backgroundColor: colors.primarySoft, borderColor: colors.primary },
  chipText: { fontFamily: fonts.bodyHeavy, color: colors.inkMuted, fontSize: 14 },
  chipTextSelected: { color: colors.primaryDark },
  categoryDot: { width: 10, height: 10, borderRadius: 5, marginRight: 6 },
  notesInput: { minHeight: 90 },
  saveButton: { backgroundColor: colors.primary, borderRadius: 16, alignItems: 'center', justifyContent: 'center', minHeight: 52, marginTop: 24 },
  saveButtonText: { color: colors.white, fontSize: 18, fontFamily: fonts.displayBold },
  disabled: { opacity: 0.55 },
});
