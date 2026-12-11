import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import DateTimePicker from '@react-native-community/datetimepicker';
import { Ionicons } from '@expo/vector-icons';
import {
  addDoc,
  collection,
  doc,
  serverTimestamp,
  writeBatch,
} from '@react-native-firebase/firestore';
import { db, timestampFromDate } from '../firebase';
import { ChoreSchedule, ChoreTemplate, Profile, Weekday } from '../types';
import { notifyChoreAssigned } from '../utils/callableFunctions';
import { triggerHapticSuccess } from '../utils/sendPushNotification';
import { dateKey, formatSchedule, nextScheduledDate, WEEKDAY_LABELS } from '../utils/schedule';
import { Avatar } from '../components/Avatar';
import { cardShadow, colors, field, fonts, placeholderColor, radii, text } from '../theme';

interface AssignScreenProps {
  profile: Profile;
  familyMembers: Profile[];
  templates: ChoreTemplate[];
}

type ScheduleMode = 'once' | 'weekdays';

const getErrorMessage = (error: unknown) =>
  error instanceof Error && error.message ? error.message : 'Unknown error occurred.';

export const AssignScreen: React.FC<AssignScreenProps> = ({ profile, familyMembers, templates }) => {
  const defaultTime = useMemo(() => {
    const value = new Date();
    value.setHours(18, 0, 0, 0);
    return value;
  }, []);
  const [title, setTitle] = useState('');
  const [desc, setDesc] = useState('');
  const [pts, setPts] = useState('5');
  const [selectedUid, setSelectedUid] = useState('');
  const [date, setDate] = useState(new Date());
  const [time, setTime] = useState(defaultTime);
  const [scheduleMode, setScheduleMode] = useState<ScheduleMode>('once');
  const [weekdays, setWeekdays] = useState<Weekday[]>([1, 2, 3, 4, 5]);
  const [saveAsTemplate, setSaveAsTemplate] = useState(false);
  const [selectedTemplateId, setSelectedTemplateId] = useState<string | null>(null);
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [showTimePicker, setShowTimePicker] = useState(false);
  const [saving, setSaving] = useState(false);

  const children = useMemo(
    () => familyMembers.filter((member) => member.role === 'child' && member.displayName?.trim()),
    [familyMembers]
  );
  const parents = useMemo(
    () => familyMembers.filter((member) => member.role === 'parent' && member.displayName?.trim()),
    [familyMembers]
  );
  const activeTemplates = useMemo(() => templates.filter((template) => template.title?.trim()), [templates]);

  const buildSchedule = (): ChoreSchedule => ({
    weekdays: scheduleMode === 'weekdays' ? weekdays : [date.getDay() as Weekday],
    hour: time.getHours(),
    minute: time.getMinutes(),
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Chicago',
  });

  const resolveDueAt = () => {
    if (scheduleMode === 'weekdays') {
      return nextScheduledDate(buildSchedule(), new Date());
    }
    const dueAt = new Date(date.getTime());
    dueAt.setHours(time.getHours(), time.getMinutes(), 0, 0);
    return dueAt;
  };

  const toggleWeekday = (weekday: Weekday) => {
    setWeekdays((current) =>
      current.includes(weekday)
        ? current.filter((value) => value !== weekday)
        : [...current, weekday].sort((a, b) => a - b)
    );
  };

  const applyTemplate = (template: ChoreTemplate) => {
    setTitle(template.title);
    setDesc(template.description || '');
    setPts(String(template.points || 0));
    setSelectedUid(template.isBounty ? 'BOUNTY' : template.assignedToUid || '');
    setWeekdays(template.schedule.weekdays);
    const templateTime = new Date();
    templateTime.setHours(template.schedule.hour, template.schedule.minute, 0, 0);
    setTime(templateTime);
    setScheduleMode('once');
    setSaveAsTemplate(false);
    setSelectedTemplateId(template.id);
  };

  const resetForm = () => {
    setTitle('');
    setDesc('');
    setPts('5');
    setSelectedUid('');
    setDate(new Date());
    setScheduleMode('once');
    setSaveAsTemplate(false);
    setSelectedTemplateId(null);
  };

  const save = async () => {
    if (!title.trim() || !selectedUid) {
      Alert.alert('Missing Information', 'Provide a title and select a person.');
      return;
    }
    if (scheduleMode === 'weekdays' && !weekdays.length) {
      Alert.alert('Choose Days', 'Select at least one weekday for this routine.');
      return;
    }

    const points = Number(pts);
    if (!Number.isInteger(points) || points < 0) {
      Alert.alert('Invalid Points', 'Points must be a whole number of zero or more.');
      return;
    }

    const isBounty = selectedUid === 'BOUNTY';
    const target = isBounty ? null : familyMembers.find((member) => member.uid === selectedUid);
    if (!isBounty && !target) {
      Alert.alert('Person Not Found', 'Select a current member of your family.');
      return;
    }

    const dueAt = resolveDueAt();
    if (!dueAt) {
      Alert.alert('Schedule Error', 'Unable to find the next selected weekday.');
      return;
    }

    setSaving(true);
    try {
      const schedule = buildSchedule();
      const shouldCreateTemplate = !selectedTemplateId && (saveAsTemplate || scheduleMode === 'weekdays');
      const templateRef = shouldCreateTemplate ? doc(collection(db, 'choreTemplates')) : null;
      const templateId = selectedTemplateId || templateRef?.id || null;
      const followingDueAt = nextScheduledDate(schedule, dueAt, false);

      const templateData = templateRef
        ? {
          title: title.trim(),
          description: desc.trim(),
          points,
          assignedTo: isBounty ? 'Anyone' : target!.displayName.trim(),
          assignedToUid: isBounty ? null : target!.uid,
          isBounty,
          required: !isBounty,
          familyCode: profile.familyCode,
          steps: [],
          schedule,
          nextDueAt: followingDueAt ? timestampFromDate(followingDueAt) : timestampFromDate(dueAt),
          active: scheduleMode === 'weekdays',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          createdByUid: profile.uid,
          createdByName: profile.displayName,
        }
        : null;

      const choreData = {
        title: title.trim(),
        description: desc.trim(),
        points,
        assignedTo: isBounty ? 'Anyone' : target!.displayName.trim(),
        assignedToUid: isBounty ? null : target!.uid,
        familyCode: profile.familyCode,
        status: 'pending',
        createdAt: serverTimestamp(),
        repeat: 'none',
        dueAt: timestampFromDate(dueAt),
        steps: [],
        archived: false,
        archivedAt: null,
        isBounty,
        required: !isBounty,
        templateId: templateId || null,
        scheduledDate: dateKey(dueAt),
      };

      let createdChoreId = '';
      if (templateRef && templateData && templateId) {
        const choreRef = scheduleMode === 'weekdays'
          ? doc(collection(db, 'chores'), `${templateId}_${dateKey(dueAt)}`)
          : doc(collection(db, 'chores'));
        const batch = writeBatch(db);
        batch.set(templateRef, templateData);
        batch.set(choreRef, choreData);
        await batch.commit();
        createdChoreId = choreRef.id;
      } else {
        const choreRef = await addDoc(collection(db, 'chores'), choreData);
        createdChoreId = choreRef.id;
      }

      let notificationWarning: string | null = null;
      try {
        const delivery = await notifyChoreAssigned(createdChoreId);
        if (delivery.failed > 0) {
          notificationWarning = `${delivery.failed} device${delivery.failed === 1 ? '' : 's'} rejected the push.`;
        }
      } catch (notificationError) {
        notificationWarning = getErrorMessage(notificationError);
        console.warn('Assignment notification failed:', notificationError);
      }

      triggerHapticSuccess();
      const successTitle = title.trim();
      const successMode = scheduleMode;
      const successMessage = successMode === 'weekdays'
        ? `${successTitle} will repeat on ${formatSchedule(schedule)}.`
        : `${successTitle} was assigned successfully.`;
      resetForm();
      Alert.alert(
        successMode === 'weekdays' ? 'Routine Scheduled' : 'Chore Assigned',
        notificationWarning
          ? `${successMessage}\n\nNotification not sent: ${notificationWarning}`
          : successMessage
      );
    } catch (error: unknown) {
      console.error('Save Chore Error:', error);
      Alert.alert('Assignment Failed', getErrorMessage(error));
    } finally {
      setSaving(false);
    }
  };

  const renderPersonChip = (member: Profile) => {
    const active = selectedUid === member.uid;
    return (
      <TouchableOpacity
        key={member.uid}
        accessibilityRole="button"
        accessibilityState={{ selected: active }}
        style={[styles.personChip, active && styles.personChipActive]}
        onPress={() => setSelectedUid(member.uid)}
      >
        <Avatar uid={member.uid} name={member.displayName} size={30} />
        <Text style={[styles.personChipText, active && styles.personChipTextActive]}>{member.displayName}</Text>
      </TouchableOpacity>
    );
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Text style={styles.eyebrow}>ASSIGN</Text>
      <Text style={styles.title}>Assign & schedule</Text>

      {activeTemplates.length ? (
        <View style={styles.formCard}>
          <Text style={styles.sectionTitle}>Reusable templates</Text>
          <Text style={styles.helperText}>Tap a template to fill the form, then choose a date and assign it again.</Text>
          {activeTemplates.map((template) => {
            const active = selectedTemplateId === template.id;
            return (
              <TouchableOpacity
                key={template.id}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                style={[styles.templateRow, active && styles.templateRowActive]}
                onPress={() => applyTemplate(template)}
              >
                <View style={[styles.templateIcon, template.isBounty && styles.templateIconBounty]}>
                  <Ionicons name={template.active ? 'repeat' : 'copy-outline'} size={18} color={template.isBounty ? colors.bountyInk : colors.primaryDark} />
                </View>
                <View style={styles.templateCopy}>
                  <Text style={styles.templateTitle}>{template.title}</Text>
                  <Text style={styles.templateMeta}>
                    {template.active ? formatSchedule(template.schedule) : 'Reusable one-time template'} · {template.points} pts
                  </Text>
                </View>
                <Text style={styles.templateUse}>Use</Text>
              </TouchableOpacity>
            );
          })}
        </View>
      ) : null}

      <View style={styles.formCard}>
        {selectedTemplateId ? (
          <View style={styles.selectedTemplateBanner}>
            <Ionicons name="copy" size={16} color={colors.primaryDark} />
            <Text style={styles.selectedTemplateText}>Using a saved template</Text>
            <TouchableOpacity accessibilityRole="button" onPress={resetForm} style={styles.clearTemplateButton}>
              <Text style={styles.clearTemplateText}>Clear</Text>
            </TouchableOpacity>
          </View>
        ) : null}

        <Text style={styles.inputLabel}>Title</Text>
        <TextInput
          style={styles.input}
          value={title}
          onChangeText={setTitle}
          placeholder="e.g., Empty the dishwasher"
          placeholderTextColor={placeholderColor}
          accessibilityLabel="Title"
        />

        <Text style={styles.inputLabel}>Points</Text>
        <View style={styles.pointsField}>
          <Ionicons name="star" size={20} color={colors.points} />
          <TextInput
            style={styles.pointsInput}
            value={pts}
            onChangeText={setPts}
            keyboardType="numeric"
            accessibilityLabel="Points"
          />
          <Text style={styles.pointsSuffix}>pts</Text>
        </View>

        <Text style={styles.inputLabel}>Description (Optional)</Text>
        <TextInput
          style={[styles.input, styles.descriptionInput]}
          value={desc}
          onChangeText={setDesc}
          multiline
          placeholder="What does done look like?"
          placeholderTextColor={placeholderColor}
          accessibilityLabel="Description"
        />

        <Text style={styles.inputLabel}>To Whom?</Text>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityState={{ selected: selectedUid === 'BOUNTY' }}
          style={[styles.bountyChip, selectedUid === 'BOUNTY' && styles.bountyChipActive]}
          onPress={() => setSelectedUid('BOUNTY')}
        >
          <Ionicons name="trophy" size={18} color={selectedUid === 'BOUNTY' ? colors.white : colors.bounty} />
          <Text style={[styles.bountyChipText, selectedUid === 'BOUNTY' && styles.personChipTextActive]}>Bounty (Optional)</Text>
          <Text style={[styles.bountyChipHint, selectedUid === 'BOUNTY' && styles.personChipTextActive]}>anyone can grab it</Text>
        </TouchableOpacity>
        {children.length ? <Text style={styles.groupLabel}>Children</Text> : null}
        <View style={styles.chipRow}>
          {children.map(renderPersonChip)}
        </View>
        {parents.length ? <Text style={styles.groupLabel}>Parents</Text> : null}
        <View style={styles.chipRow}>
          {parents.map(renderPersonChip)}
        </View>

        <Text style={[styles.inputLabel, styles.inputLabelSpaced]}>Schedule</Text>
        <View style={styles.segmentedRow}>
          {(['once', 'weekdays'] as const).map((mode) => (
            <TouchableOpacity
              key={mode}
              accessibilityRole="button"
              accessibilityState={{ selected: scheduleMode === mode }}
              style={[styles.segmentButton, scheduleMode === mode && styles.segmentButtonActive]}
              onPress={() => setScheduleMode(mode)}
            >
              <Ionicons
                name={mode === 'once' ? 'calendar-clear' : 'repeat'}
                size={16}
                color={scheduleMode === mode ? colors.primaryDark : colors.inkMuted}
              />
              <Text style={[styles.segmentText, scheduleMode === mode && styles.segmentTextActive]}>
                {mode === 'once' ? 'One time' : 'Weekdays'}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        {scheduleMode === 'weekdays' ? (
          <View style={styles.weekdayRow}>
            {WEEKDAY_LABELS.map((weekday) => (
              <TouchableOpacity
                key={weekday.value}
                accessibilityRole="button"
                accessibilityLabel={weekday.label}
                accessibilityState={{ selected: weekdays.includes(weekday.value) }}
                style={[styles.weekdayButton, weekdays.includes(weekday.value) && styles.weekdayButtonActive]}
                onPress={() => toggleWeekday(weekday.value)}
              >
                <Text style={[styles.weekdayText, weekdays.includes(weekday.value) && styles.weekdayTextActive]}>
                  {weekday.short}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        ) : (
          <TouchableOpacity accessibilityRole="button" style={styles.inputButton} onPress={() => setShowDatePicker(true)}>
            <Ionicons name="calendar-outline" size={20} color={colors.primaryDark} />
            <Text style={styles.inputButtonText}>{date.toLocaleDateString([], { month: 'long', day: 'numeric', year: 'numeric' })}</Text>
          </TouchableOpacity>
        )}

        <TouchableOpacity accessibilityRole="button" style={styles.inputButton} onPress={() => setShowTimePicker(true)}>
          <Ionicons name="time-outline" size={20} color={colors.primaryDark} />
          <Text style={styles.inputButtonText}>{time.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</Text>
        </TouchableOpacity>

        {showDatePicker ? (
          <DateTimePicker
            value={date}
            mode="date"
            display="default"
            onChange={(_, nextDate) => {
              setShowDatePicker(false);
              if (nextDate) setDate(nextDate);
            }}
          />
        ) : null}
        {showTimePicker ? (
          <DateTimePicker
            value={time}
            mode="time"
            display={Platform.OS === 'ios' ? 'spinner' : 'default'}
            onChange={(_, nextTime) => {
              if (Platform.OS !== 'ios') setShowTimePicker(false);
              if (nextTime) setTime(nextTime);
            }}
          />
        ) : null}

        {scheduleMode === 'once' && !selectedTemplateId ? (
          <TouchableOpacity
            accessibilityRole="checkbox"
            accessibilityState={{ checked: saveAsTemplate }}
            style={styles.checkboxRow}
            onPress={() => setSaveAsTemplate((current) => !current)}
          >
            <View style={[styles.checkbox, saveAsTemplate && styles.checkboxActive]}>
              {saveAsTemplate ? <Ionicons name="checkmark" size={16} color={colors.white} /> : null}
            </View>
            <View style={styles.checkboxCopy}>
              <Text style={styles.checkboxTitle}>Save as reusable template</Text>
              <Text style={styles.helperText}>Keep the details for quick assignment later.</Text>
            </View>
          </TouchableOpacity>
        ) : null}

        <TouchableOpacity
          accessibilityRole="button"
          style={[styles.primaryBtn, saving && styles.disabledBtn]}
          onPress={save}
          disabled={saving}
        >
          {saving ? (
            <ActivityIndicator color={colors.white} />
          ) : (
            <Text style={styles.primaryBtnText}>{scheduleMode === 'weekdays' ? 'Create Routine' : 'Assign Chore'}</Text>
          )}
        </TouchableOpacity>
      </View>
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.ground },
  content: { paddingHorizontal: 20, paddingTop: 24, paddingBottom: 120 },
  eyebrow: text.eyebrow,
  title: text.screenTitle,
  sectionTitle: text.sectionTitle,
  helperText: { ...text.meta, marginTop: 2, lineHeight: 18 },
  formCard: { backgroundColor: colors.surface, borderRadius: radii.lg, padding: 18, marginTop: 16, ...cardShadow },
  inputLabel: { ...text.label, marginTop: 14 },
  inputLabelSpaced: { marginTop: 20 },
  input: field,
  descriptionInput: { minHeight: 84, textAlignVertical: 'top' },
  pointsField: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 8,
    backgroundColor: colors.pointsSofter,
    borderRadius: 14,
    borderWidth: 2,
    borderColor: colors.pointsBorder,
    paddingHorizontal: 14,
    minHeight: 50,
  },
  pointsInput: { width: 72, fontFamily: fonts.displayBold, fontSize: 20, color: colors.pointsInk, paddingVertical: 8 },
  pointsSuffix: { fontFamily: fonts.bodyHeavy, fontSize: 14, color: colors.pointsInk },
  inputButton: { ...field, flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 10 },
  inputButtonText: { fontFamily: fonts.bodyHeavy, fontSize: 16, color: colors.ink },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  personChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingLeft: 5,
    paddingRight: 14,
    minHeight: 44,
    borderRadius: radii.pill,
    backgroundColor: colors.ground,
    borderWidth: 2,
    borderColor: colors.line,
  },
  personChipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  personChipText: { fontFamily: fonts.bodyHeavy, fontSize: 15, color: colors.ink },
  personChipTextActive: { color: colors.white },
  bountyChip: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
    minHeight: 48,
    paddingHorizontal: 14,
    borderRadius: radii.md,
    backgroundColor: colors.bountySoft,
    borderWidth: 2,
    borderColor: colors.bountySoft,
  },
  bountyChipActive: { backgroundColor: colors.bounty, borderColor: colors.bounty },
  bountyChipText: { fontFamily: fonts.bodyHeavy, fontSize: 15, color: colors.bountyInk },
  bountyChipHint: { fontFamily: fonts.bodyBold, fontSize: 13, color: colors.bountyMuted },
  groupLabel: { ...text.eyebrow, textTransform: 'uppercase', marginTop: 14, marginBottom: 8, marginLeft: 2 },
  segmentedRow: { flexDirection: 'row', backgroundColor: colors.track, padding: 4, borderRadius: radii.md },
  segmentButton: { flex: 1, flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center', minHeight: 42, borderRadius: 14 },
  segmentButtonActive: { backgroundColor: colors.surface },
  segmentText: { fontFamily: fonts.bodyHeavy, fontSize: 15, color: colors.inkMuted },
  segmentTextActive: { color: colors.primaryDark },
  weekdayRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 14 },
  weekdayButton: { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.ground, borderWidth: 2, borderColor: colors.line },
  weekdayButtonActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  weekdayText: { fontFamily: fonts.bodyHeavy, color: colors.inkMuted },
  weekdayTextActive: { color: colors.white },
  checkboxRow: { flexDirection: 'row', alignItems: 'center', marginTop: 18, minHeight: 44 },
  checkbox: { width: 28, height: 28, borderRadius: 9, borderWidth: 2, borderColor: colors.line, backgroundColor: colors.ground, alignItems: 'center', justifyContent: 'center' },
  checkboxActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  checkboxCopy: { flex: 1, marginLeft: 12 },
  checkboxTitle: { fontFamily: fonts.bodyHeavy, fontSize: 15, color: colors.ink },
  primaryBtn: { marginTop: 24, backgroundColor: colors.primary, borderRadius: 16, minHeight: 54, alignItems: 'center', justifyContent: 'center' },
  disabledBtn: { backgroundColor: colors.inkFaint },
  primaryBtnText: { color: colors.white, fontFamily: fonts.displayBold, fontSize: 19 },
  templateRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, paddingHorizontal: 8, marginHorizontal: -8, marginTop: 6, borderRadius: 14, minHeight: 56 },
  templateRowActive: { backgroundColor: colors.primarySoft },
  templateIcon: { width: 38, height: 38, borderRadius: 12, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center', marginRight: 12 },
  templateIconBounty: { backgroundColor: colors.bountySoft },
  templateCopy: { flex: 1 },
  templateTitle: { fontFamily: fonts.bodyHeavy, fontSize: 15, color: colors.ink },
  templateMeta: { ...text.meta, fontSize: 12, marginTop: 2 },
  templateUse: { fontFamily: fonts.bodyHeavy, color: colors.primaryDark, marginLeft: 12 },
  selectedTemplateBanner: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: colors.primarySoft, borderRadius: 14, paddingLeft: 12, marginBottom: 4 },
  selectedTemplateText: { flex: 1, fontFamily: fonts.bodyHeavy, color: colors.primaryDark },
  clearTemplateButton: { minHeight: 44, paddingHorizontal: 14, justifyContent: 'center' },
  clearTemplateText: { fontFamily: fonts.bodyHeavy, color: colors.primaryDark },
});
