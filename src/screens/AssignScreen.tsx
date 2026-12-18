import React, { useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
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
import {
  dateKey,
  describeWeekdays,
  formatSchedule,
  isRepeatingSchedule,
  nextScheduledDate,
  sameWeekdays,
  WEEKDAY_LABELS,
  WEEKDAY_PRESETS,
} from '../utils/schedule';
import {
  deleteSchedule,
  pauseSchedule,
  resumeSchedule,
  ScheduleDetails,
  startSchedule,
  updateSchedule,
  updateTemplate,
} from '../utils/choreScheduleActions';
import { confirmAction, showNotice } from '../utils/notice';
import { Avatar } from '../components/Avatar';
import { cardShadow, colors, field, fonts, placeholderColor, radii, text } from '../theme';

interface AssignScreenProps {
  profile: Profile;
  familyMembers: Profile[];
  templates: ChoreTemplate[];
}

type ScheduleMode = 'once' | 'repeat';

const getErrorMessage = (error: unknown) =>
  error instanceof Error && error.message ? error.message : 'Unknown error occurred.';

const formatNextDue = (value: Date) =>
  value.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' }) +
  ' at ' +
  value.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

const noDeviceMessage = (names: string[]) => {
  if (names.length > 1) {
    return 'None of the kids\' phones are set up for notifications yet. Open the app on each phone and allow notifications when asked.';
  }
  const name = names[0];
  return `${name}'s phone isn't set up for notifications yet. Open the app on ${name}'s phone and allow notifications when asked.`;
};

const notifyQuietly = async (choreId: string) => {
  try {
    const delivery = await notifyChoreAssigned(choreId);
    if (delivery.noDevice?.length) return noDeviceMessage(delivery.noDevice);
    return delivery.failed > 0
      ? `${delivery.failed} device${delivery.failed === 1 ? '' : 's'} rejected the push.`
      : null;
  } catch (notificationError) {
    console.warn('Assignment notification failed:', notificationError);
    return getErrorMessage(notificationError);
  }
};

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
  const [editingTemplate, setEditingTemplate] = useState<ChoreTemplate | null>(null);
  const [busyTemplateId, setBusyTemplateId] = useState<string | null>(null);
  const [scheduleNotice, setScheduleNotice] = useState<string | null>(null);
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});
  const scrollRef = useRef<ScrollView>(null);
  const formY = useRef(0);

  const children = useMemo(
    () => familyMembers.filter((member) => member.role === 'child' && member.displayName?.trim()),
    [familyMembers]
  );
  const parents = useMemo(
    () => familyMembers.filter((member) => member.role === 'parent' && member.displayName?.trim()),
    [familyMembers]
  );
  const namedTemplates = useMemo(() => templates.filter((template) => template.title?.trim()), [templates]);
  const schedules = useMemo(() => namedTemplates.filter(isRepeatingSchedule), [namedTemplates]);
  // Schedules nested under the person they're for: kids first, then parents, then bounties.
  const scheduleGroups = useMemo(() => {
    const order = [...children, ...parents];
    const groups = new Map<string, { key: string; uid: string | null; name: string; isBounty: boolean; items: ChoreTemplate[] }>();
    schedules.forEach((template) => {
      const isBountyGroup = template.isBounty === true || !template.assignedToUid;
      const key = isBountyGroup ? 'BOUNTY' : template.assignedToUid!;
      const member = isBountyGroup ? null : familyMembers.find((item) => item.uid === key);
      if (!groups.has(key)) {
        groups.set(key, {
          key,
          uid: isBountyGroup ? null : key,
          name: isBountyGroup ? 'Bounties' : member?.displayName?.trim() || template.assignedTo || 'Someone',
          isBounty: isBountyGroup,
          items: [],
        });
      }
      groups.get(key)!.items.push(template);
    });
    const rank = (key: string) => {
      if (key === 'BOUNTY') return order.length + 1;
      const index = order.findIndex((member) => member.uid === key);
      return index === -1 ? order.length : index;
    };
    return [...groups.values()]
      .map((group) => ({
        ...group,
        items: [...group.items].sort(
          (a, b) => Number(!a.active) - Number(!b.active) || a.title.localeCompare(b.title, 'en')
        ),
      }))
      .sort((a, b) => rank(a.key) - rank(b.key) || a.name.localeCompare(b.name, 'en'));
  }, [schedules, children, parents, familyMembers]);
  // A short list starts open; a long one starts folded so each person is one line.
  // Editing a one-time saved template (not a repeating schedule): no date, no repeat switch.
  const editingOneTime = editingTemplate ? !isRepeatingSchedule(editingTemplate) : false;

  const groupsStartOpen = schedules.length <= 4;
  const isGroupOpen = (key: string) =>
    openGroups[key] ?? (groupsStartOpen || scheduleGroups.some((group) => group.key === key && group.items.some((item) => item.id === editingTemplate?.id || item.id === busyTemplateId)));
  const toggleGroup = (key: string) => setOpenGroups((current) => ({ ...current, [key]: !isGroupOpen(key) }));

  const oneTimeTemplates = useMemo(
    () => namedTemplates.filter((template) => !isRepeatingSchedule(template)),
    [namedTemplates]
  );
  const selectedTemplate = useMemo(
    () => templates.find((template) => template.id === selectedTemplateId) || null,
    [templates, selectedTemplateId]
  );

  const buildSchedule = (): ChoreSchedule => ({
    weekdays: scheduleMode === 'repeat' ? weekdays : [date.getDay() as Weekday],
    hour: time.getHours(),
    minute: time.getMinutes(),
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Chicago',
  });

  const resolveDueAt = () => {
    if (scheduleMode === 'repeat') {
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
    setEditingTemplate(null);
  };

  const scrollToForm = () => {
    requestAnimationFrame(() => scrollRef.current?.scrollTo({ y: Math.max(formY.current - 12, 0), animated: true }));
  };

  const startEdit = (template: ChoreTemplate) => {
    setTitle(template.title);
    setDesc(template.description || '');
    setPts(String(template.points || 0));
    setSelectedUid(template.isBounty ? 'BOUNTY' : template.assignedToUid || '');
    setWeekdays([...template.schedule.weekdays].sort((a, b) => a - b));
    const templateTime = new Date();
    templateTime.setHours(template.schedule.hour, template.schedule.minute, 0, 0);
    setTime(templateTime);
    setScheduleMode(isRepeatingSchedule(template) ? 'repeat' : 'once');
    setSaveAsTemplate(false);
    setSelectedTemplateId(null);
    setEditingTemplate(template);
    setScheduleNotice(null);
    scrollToForm();
  };

  const runScheduleAction = async (template: ChoreTemplate, action: () => Promise<string>) => {
    setBusyTemplateId(template.id);
    setScheduleNotice(null);
    try {
      setScheduleNotice(await action());
      triggerHapticSuccess();
    } catch (error: unknown) {
      console.error('Schedule action failed:', error);
      showNotice('Something went wrong', getErrorMessage(error));
    } finally {
      setBusyTemplateId(null);
    }
  };

  const removedText = (count: number) =>
    count ? ` ${count} upcoming chore${count === 1 ? ' was' : 's were'} removed.` : '';

  const pause = (template: ChoreTemplate) =>
    runScheduleAction(template, async () => {
      const removed = await pauseSchedule(template, profile);
      return `Paused ${template.title}. No new chores until you resume it.${removedText(removed)}`;
    });

  const resume = (template: ChoreTemplate) =>
    runScheduleAction(template, async () => {
      const result = await resumeSchedule(template, profile);
      if (result.choreId && result.isNewChore) await notifyQuietly(result.choreId);
      return result.firstDueAt
        ? `Resumed ${template.title}. Next one is ${formatNextDue(result.firstDueAt)}.`
        : `Resumed ${template.title}.`;
    });

  const remove = (template: ChoreTemplate) => {
    const repeating = isRepeatingSchedule(template);
    confirmAction(
      repeating ? 'Delete this schedule?' : 'Delete this template?',
      repeating
        ? `${template.title} will stop repeating and any upcoming chores from it are removed. Finished chores and points stay.`
        : `${template.title} will be removed from your saved templates. Chores already assigned stay.`,
      'Delete',
      () => {
        if (editingTemplate?.id === template.id || selectedTemplateId === template.id) resetForm();
        runScheduleAction(template, async () => {
          const removed = await deleteSchedule(template);
          return `Deleted ${template.title}.${removedText(removed)}`;
        });
      }
    );
  };

  const applyPreset = (presetWeekdays: Weekday[]) => setWeekdays([...presetWeekdays]);

  const resetForm = () => {
    setTitle('');
    setDesc('');
    setPts('5');
    setSelectedUid('');
    setDate(new Date());
    setScheduleMode('once');
    setSaveAsTemplate(false);
    setSelectedTemplateId(null);
    setEditingTemplate(null);
  };

  const save = async () => {
    if (!title.trim() || !selectedUid) {
      showNotice('Missing Information', 'Provide a title and select a person.');
      return;
    }
    if (scheduleMode === 'repeat' && !weekdays.length) {
      showNotice('Choose Days', 'Pick at least one day for this chore to repeat on.');
      return;
    }

    const points = Number(pts);
    if (!Number.isInteger(points) || points < 0) {
      showNotice('Invalid Points', 'Points must be a whole number of zero or more.');
      return;
    }

    const isBounty = selectedUid === 'BOUNTY';
    const target = isBounty ? null : familyMembers.find((member) => member.uid === selectedUid);
    if (!isBounty && !target) {
      showNotice('Person Not Found', 'Select a current member of your family.');
      return;
    }

    const dueAt = resolveDueAt();
    if (!dueAt) {
      showNotice('Schedule Error', 'Unable to find the next selected weekday.');
      return;
    }

    setSaving(true);
    try {
      const schedule = buildSchedule();
      const details: ScheduleDetails = {
        title: title.trim(),
        description: desc.trim(),
        points,
        assignedTo: isBounty ? 'Anyone' : target!.displayName.trim(),
        assignedToUid: isBounty ? null : target!.uid,
        isBounty,
        schedule,
      };

      if (editingTemplate && editingOneTime) {
        await updateTemplate(editingTemplate, details, profile);
        triggerHapticSuccess();
        resetForm();
        showNotice('Template Updated', `Saved changes to ${details.title}. Chores already assigned from it stay as they were.`);
        return;
      }

      // Editing a schedule, or turning a saved one-time template into a repeating one.
      const existingTemplate = editingTemplate
        || (scheduleMode === 'repeat' && selectedTemplate && !isRepeatingSchedule(selectedTemplate) ? selectedTemplate : null);
      if (existingTemplate) {
        const editing = Boolean(editingTemplate);
        const result = editing
          ? await updateSchedule(existingTemplate, details, profile)
          : await startSchedule(existingTemplate, details, profile);
        const warning = result.choreId && result.isNewChore ? await notifyQuietly(result.choreId) : null;
        triggerHapticSuccess();
        const name = details.title;
        const message = !result.firstDueAt
          ? `${name} repeats: ${formatSchedule(schedule)}. It stays paused until you resume it.`
          : `${name} repeats: ${formatSchedule(schedule)}. Next one is ${formatNextDue(result.firstDueAt)}.`;
        resetForm();
        setScheduleNotice(editing ? `Saved changes to ${name}.` : null);
        showNotice(
          editing ? 'Schedule Updated' : 'Routine Scheduled',
          warning ? `${message}\n\nNo notification sent: ${warning}` : message
        );
        return;
      }

      const shouldCreateTemplate = scheduleMode === 'repeat' || (!selectedTemplateId && saveAsTemplate);
      const templateRef = shouldCreateTemplate ? doc(collection(db, 'choreTemplates')) : null;
      const templateId = templateRef?.id || selectedTemplateId || null;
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
          active: scheduleMode === 'repeat',
          paused: false,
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
        const choreRef = scheduleMode === 'repeat'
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

      const notificationWarning = await notifyQuietly(createdChoreId);

      triggerHapticSuccess();
      const successTitle = title.trim();
      const successMode = scheduleMode;
      const successMessage = successMode === 'repeat'
        ? `${successTitle} repeats: ${formatSchedule(schedule)}.`
        : `${successTitle} was assigned successfully.`;
      resetForm();
      showNotice(
        successMode === 'repeat' ? 'Routine Scheduled' : 'Chore Assigned',
        notificationWarning
          ? `${successMessage}\n\nNo notification sent: ${notificationWarning}`
          : successMessage
      );
    } catch (error: unknown) {
      console.error('Save Chore Error:', error);
      showNotice(editingTemplate ? 'Save Failed' : 'Assignment Failed', getErrorMessage(error));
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
    <ScrollView ref={scrollRef} style={styles.container} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Text style={styles.eyebrow}>ASSIGN</Text>
      <Text style={styles.title}>Assign & schedule</Text>

      {schedules.length || scheduleNotice ? (
        <View style={styles.formCard}>
          <Text style={styles.sectionTitle}>Repeating schedules</Text>
          <Text style={styles.helperText}>Tap a name to see their schedules. Each one can be edited, paused or deleted.</Text>
          {scheduleNotice ? (
            <View style={styles.noticeBanner} accessibilityLiveRegion="polite">
              <Ionicons name="checkmark-circle" size={18} color={colors.done} />
              <Text style={styles.noticeText}>{scheduleNotice}</Text>
              <TouchableOpacity accessibilityRole="button" accessibilityLabel="Dismiss" onPress={() => setScheduleNotice(null)} style={styles.noticeClose}>
                <Ionicons name="close" size={18} color={colors.inkMuted} />
              </TouchableOpacity>
            </View>
          ) : null}
          {scheduleGroups.map((group) => {
            const open = isGroupOpen(group.key);
            const pausedCount = group.items.filter((item) => !item.active).length;
            return (
              <View key={group.key} style={styles.group}>
                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityState={{ expanded: open }}
                  accessibilityLabel={`${group.name}, ${group.items.length} schedule${group.items.length === 1 ? '' : 's'}`}
                  style={styles.groupHeader}
                  onPress={() => toggleGroup(group.key)}
                >
                  {group.isBounty ? (
                    <View style={styles.bountyAvatar}>
                      <Ionicons name="trophy" size={16} color={colors.bounty} />
                    </View>
                  ) : (
                    <Avatar uid={group.uid} name={group.name} size={34} />
                  )}
                  <View style={styles.templateCopy}>
                    <Text style={styles.groupName}>{group.name}</Text>
                    <Text style={styles.templateMeta}>
                      {group.items.length} schedule{group.items.length === 1 ? '' : 's'}
                      {pausedCount ? ` · ${pausedCount} paused` : ''}
                    </Text>
                  </View>
                  <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={20} color={colors.inkMuted} />
                </TouchableOpacity>
                {open ? group.items.map((template) => {
                  const paused = !template.active;
                  const busy = busyTemplateId === template.id;
                  const editing = editingTemplate?.id === template.id;
                  return (
                    <View key={template.id} style={[styles.scheduleRow, editing && styles.scheduleRowEditing]}>
                      <View style={styles.templateCopy}>
                        <View style={styles.scheduleTitleRow}>
                          <Text style={[styles.templateTitle, styles.scheduleTitle, paused && styles.templateTitlePaused]} numberOfLines={2}>
                            {template.title}
                          </Text>
                          {paused ? <Text style={styles.pausedPill}>Paused</Text> : null}
                        </View>
                        <Text style={styles.templateMeta}>{formatSchedule(template.schedule)}</Text>
                        <View style={styles.rowPoints}>
                          <Ionicons name="star" size={12} color={colors.points} />
                          <Text style={styles.rowPointsText}>{template.points} pts</Text>
                        </View>
                      </View>
                      {busy ? (
                        <ActivityIndicator color={colors.primary} style={styles.rowSpinner} />
                      ) : (
                        <View style={styles.scheduleActions}>
                          <TouchableOpacity
                            accessibilityRole="button"
                            accessibilityLabel={`Edit ${template.title}`}
                            style={styles.actionIcon}
                            onPress={() => startEdit(template)}
                          >
                            <Ionicons name="create-outline" size={18} color={colors.primaryDark} />
                          </TouchableOpacity>
                          <TouchableOpacity
                            accessibilityRole="button"
                            accessibilityLabel={`${paused ? 'Resume' : 'Pause'} ${template.title}`}
                            style={styles.actionIcon}
                            onPress={() => (paused ? resume(template) : pause(template))}
                          >
                            <Ionicons name={paused ? 'play' : 'pause'} size={18} color={colors.primaryDark} />
                          </TouchableOpacity>
                          <TouchableOpacity
                            accessibilityRole="button"
                            accessibilityLabel={`Delete ${template.title}`}
                            style={[styles.actionIcon, styles.actionIconDanger]}
                            onPress={() => remove(template)}
                          >
                            <Ionicons name="trash-outline" size={18} color={colors.redo} />
                          </TouchableOpacity>
                        </View>
                      )}
                    </View>
                  );
                }) : null}
              </View>
            );
          })}
        </View>
      ) : null}

      {oneTimeTemplates.length ? (
        <View style={styles.formCard}>
          <Text style={styles.sectionTitle}>Saved templates</Text>
          <Text style={styles.helperText}>Tap a template to fill the form, then assign it once or set it to repeat. Tap the pencil to change a template.</Text>
          {oneTimeTemplates.map((template) => {
            const active = selectedTemplateId === template.id || editingTemplate?.id === template.id;
            return (
              <View key={template.id} style={[styles.templateRow, active && styles.templateRowActive]}>
                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  style={styles.templateMain}
                  onPress={() => applyTemplate(template)}
                >
                  <View style={[styles.templateIcon, template.isBounty && styles.templateIconBounty]}>
                    <Ionicons name="copy-outline" size={18} color={template.isBounty ? colors.bountyInk : colors.primaryDark} />
                  </View>
                  <View style={styles.templateCopy}>
                    <Text style={styles.templateTitle}>{template.title}</Text>
                    <Text style={styles.templateMeta}>
                      {template.isBounty ? 'Bounty' : template.assignedTo} · {template.points} pts
                    </Text>
                  </View>
                  <Text style={styles.templateUse}>Use</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityLabel={`Edit ${template.title}`}
                  disabled={busyTemplateId === template.id}
                  style={styles.iconButton}
                  onPress={() => startEdit(template)}
                >
                  <Ionicons name="create-outline" size={18} color={colors.primaryDark} />
                </TouchableOpacity>
                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityLabel={`Delete ${template.title}`}
                  disabled={busyTemplateId === template.id}
                  style={styles.iconButton}
                  onPress={() => remove(template)}
                >
                  <Ionicons name="trash-outline" size={18} color={colors.inkFaint} />
                </TouchableOpacity>
              </View>
            );
          })}
        </View>
      ) : null}

      <View style={styles.formCard} onLayout={(event) => { formY.current = event.nativeEvent.layout.y; }}>
        {editingTemplate ? (
          <View style={styles.editingBanner}>
            <Ionicons name="create" size={16} color={colors.primaryDark} />
            <View style={styles.editingCopy}>
              <Text style={styles.selectedTemplateText}>{editingOneTime ? 'Editing template' : 'Editing schedule'}</Text>
              <Text style={styles.editingMeta} numberOfLines={1}>
                {editingTemplate.title}{!editingOneTime && !editingTemplate.active ? ' · paused, stays paused' : ''}
              </Text>
            </View>
            <TouchableOpacity accessibilityRole="button" onPress={resetForm} style={styles.clearTemplateButton}>
              <Text style={styles.clearTemplateText}>Cancel</Text>
            </TouchableOpacity>
          </View>
        ) : selectedTemplateId ? (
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

        <Text style={[styles.inputLabel, styles.inputLabelSpaced]}>{editingOneTime ? 'Default time' : 'Schedule'}</Text>
        {editingTemplate ? null : (
          <View style={styles.segmentedRow}>
            {(['once', 'repeat'] as const).map((mode) => (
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
                  {mode === 'once' ? 'One time' : 'Repeats'}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        )}

        {scheduleMode === 'repeat' ? (
          <View style={styles.repeatPanel}>
            <Text style={styles.repeatPanelTitle}>Repeat on these days</Text>
            <View style={styles.presetRow}>
              {WEEKDAY_PRESETS.map((preset) => {
                const selected = sameWeekdays(preset.weekdays, weekdays);
                return (
                  <TouchableOpacity
                    key={preset.key}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    style={[styles.presetChip, selected && styles.presetChipActive]}
                    onPress={() => applyPreset(preset.weekdays)}
                  >
                    <Text style={[styles.presetText, selected && styles.presetTextActive]}>{preset.label}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>
            <View style={styles.weekdayRow}>
              {WEEKDAY_LABELS.map((weekday) => {
                const selected = weekdays.includes(weekday.value);
                return (
                  <TouchableOpacity
                    key={weekday.value}
                    accessibilityRole="checkbox"
                    accessibilityLabel={weekday.label}
                    accessibilityState={{ checked: selected }}
                    style={[styles.weekdayButton, selected && styles.weekdayButtonActive]}
                    onPress={() => toggleWeekday(weekday.value)}
                  >
                    <Text style={[styles.weekdayText, selected && styles.weekdayTextActive]}>
                      {weekday.label.slice(0, 3)}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
            <View style={styles.repeatSummary}>
              <Ionicons name="repeat" size={16} color={weekdays.length ? colors.primaryDark : colors.redo} />
              <Text style={[styles.repeatSummaryText, !weekdays.length && styles.repeatSummaryEmpty]}>
                {weekdays.length
                  ? `Repeats ${describeWeekdays(weekdays)} at ${time.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
                  : 'Pick at least one day'}
              </Text>
            </View>
          </View>
        ) : editingOneTime ? null : (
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

        {scheduleMode === 'once' && !selectedTemplateId && !editingTemplate ? (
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
            <Text style={styles.primaryBtnText}>
              {editingTemplate ? 'Save Changes' : scheduleMode === 'repeat' ? 'Create Routine' : 'Assign Chore'}
            </Text>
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
    alignContent: 'center',
    flexWrap: 'wrap',
    paddingVertical: 8,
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
  repeatPanel: { marginTop: 12, padding: 14, borderRadius: radii.md, backgroundColor: colors.ground, borderWidth: 2, borderColor: colors.primarySoft },
  repeatPanelTitle: { fontFamily: fonts.displayBold, fontSize: 16, color: colors.ink },
  presetRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 },
  presetChip: { minHeight: 36, paddingHorizontal: 12, borderRadius: radii.pill, justifyContent: 'center', backgroundColor: colors.surface, borderWidth: 2, borderColor: colors.line },
  presetChipActive: { backgroundColor: colors.primarySoft, borderColor: colors.primary },
  presetText: { fontFamily: fonts.bodyHeavy, fontSize: 13, color: colors.inkMuted },
  presetTextActive: { color: colors.primaryDark },
  weekdayRow: { flexDirection: 'row', gap: 5, marginTop: 12 },
  weekdayButton: { flex: 1, height: 46, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface, borderWidth: 2, borderColor: colors.line },
  weekdayButtonActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  weekdayText: { fontFamily: fonts.bodyHeavy, fontSize: 13, color: colors.inkMuted },
  weekdayTextActive: { color: colors.white },
  repeatSummary: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 12 },
  repeatSummaryText: { flex: 1, fontFamily: fonts.bodyHeavy, fontSize: 14, color: colors.primaryDark },
  repeatSummaryEmpty: { color: colors.redo },
  checkboxRow: { flexDirection: 'row', alignItems: 'center', marginTop: 18, minHeight: 44 },
  checkbox: { width: 28, height: 28, borderRadius: 9, borderWidth: 2, borderColor: colors.line, backgroundColor: colors.ground, alignItems: 'center', justifyContent: 'center' },
  checkboxActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  checkboxCopy: { flex: 1, marginLeft: 12 },
  checkboxTitle: { fontFamily: fonts.bodyHeavy, fontSize: 15, color: colors.ink },
  primaryBtn: { marginTop: 24, backgroundColor: colors.primary, borderRadius: 16, minHeight: 54, alignItems: 'center', justifyContent: 'center' },
  disabledBtn: { backgroundColor: colors.inkFaint },
  primaryBtnText: { color: colors.white, fontFamily: fonts.displayBold, fontSize: 19 },
  templateRow: { flexDirection: 'row', alignItems: 'center', paddingLeft: 8, marginHorizontal: -8, marginTop: 6, borderRadius: 14, minHeight: 56 },
  templateMain: { flex: 1, flexDirection: 'row', alignItems: 'center', paddingVertical: 10 },
  iconButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', marginLeft: 4 },
  templateTitlePaused: { color: colors.inkMuted },
  group: { marginTop: 12, borderRadius: radii.md, backgroundColor: colors.ground, paddingHorizontal: 12, paddingBottom: 4 },
  groupHeader: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 56 },
  groupName: { fontFamily: fonts.displayBold, fontSize: 17, color: colors.ink },
  bountyAvatar: { width: 34, height: 34, borderRadius: 17, backgroundColor: colors.bountySoft, alignItems: 'center', justifyContent: 'center' },
  scheduleRow: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: colors.surface, borderRadius: 14, paddingVertical: 10, paddingLeft: 12, paddingRight: 6, marginBottom: 8 },
  scheduleRowEditing: { borderWidth: 2, borderColor: colors.primary },
  scheduleTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  scheduleTitle: { flexShrink: 1 },
  pausedPill: { fontFamily: fonts.bodyHeavy, fontSize: 11, color: colors.inkMuted, backgroundColor: colors.track, borderRadius: radii.pill, paddingHorizontal: 8, paddingVertical: 2, overflow: 'hidden' },
  scheduleActions: { flexDirection: 'row', gap: 4 },
  rowPoints: { flexDirection: 'row', alignItems: 'center', gap: 3, marginTop: 2 },
  rowPointsText: { fontFamily: fonts.bodyHeavy, fontSize: 12, color: colors.pointsInk },
  actionIcon: { width: 38, height: 38, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primarySoft },
  actionIconDanger: { backgroundColor: colors.redoSoft },
  rowSpinner: { width: 122 },
  noticeBanner: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 12, paddingLeft: 12, borderRadius: 14, backgroundColor: colors.doneSoft },
  noticeText: { flex: 1, fontFamily: fonts.bodyBold, fontSize: 13, color: colors.ink, paddingVertical: 10 },
  noticeClose: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  editingBanner: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: colors.primarySoft, borderRadius: 14, paddingLeft: 12, marginBottom: 4 },
  editingCopy: { flex: 1, paddingVertical: 8 },
  editingMeta: { ...text.meta, fontSize: 12, marginTop: 1 },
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
