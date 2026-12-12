import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Platform,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import DateTimePicker from '@react-native-community/datetimepicker';
import { collection, doc, serverTimestamp, setDoc } from '@react-native-firebase/firestore';
import { Ionicons } from '@expo/vector-icons';
import { InviteCard } from '../components/InviteCard';
import { cardShadow, colors, field, fonts, radii, text } from '../theme';
import { AppVersionInfo } from '../components/AppVersionInfo';
import { db } from '../firebase';
import { Chore, FamilySettings, Profile } from '../types';
import {
  EXTRA_DAILY_LIMIT_OPTIONS,
  formatReminderLeadMinutes,
  normalizeExtraChoreSettings,
  normalizeReminderSettings,
  REMINDER_LEAD_OPTIONS,
} from '../utils/familySettings';
import { Avatar } from '../components/Avatar';
import { namesMatch } from '../utils/nameMatch';
import { sendChoreReminders } from '../utils/callableFunctions';
import { triggerHapticSuccess } from '../utils/sendPushNotification';

interface ParentSettingsScreenProps {
  profile: Profile;
  familyMembers: Profile[];
  chores: Chore[];
  familySettings: FamilySettings;
}

const isOpenChore = (status?: string) =>
  status === 'pending' || status === 'in_progress' || status === 'redo';

const formatTimeLabel = (date: Date) =>
  date.toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
  });

const getDueDate = (chore: Chore) => {
  const dueAt = (chore as any)?.dueAt;
  if (!dueAt) return null;
  const date = dueAt?.toDate ? dueAt.toDate() : dueAt instanceof Date ? dueAt : new Date(dueAt);
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return null;
  return date;
};

const formatDueLabel = (chore: Chore) => {
  const date = getDueDate(chore);
  if (!date) return 'No due date';
  return date.toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
};

const buildReminderTime = (hour: number, minute: number) => {
  const next = new Date();
  next.setHours(hour, minute, 0, 0);
  return next;
};

export const ParentSettingsScreen: React.FC<ParentSettingsScreenProps> = ({
  profile,
  familyMembers,
  chores,
  familySettings,
}) => {
  const normalizedSettings = normalizeReminderSettings(familySettings.reminderSettings);
  const [morningReminderTime, setMorningReminderTime] = useState<Date>(() =>
    buildReminderTime(
      normalizedSettings.morningReminderHour,
      normalizedSettings.morningReminderMinute
    )
  );
  const [finalReminderLeadMinutes, setFinalReminderLeadMinutes] = useState(
    normalizedSettings.finalReminderLeadMinutes
  );
  const [showTimePicker, setShowTimePicker] = useState(false);
  const [saving, setSaving] = useState(false);
  const [sendingKey, setSendingKey] = useState<string | null>(null);
  const extraSettings = normalizeExtraChoreSettings(familySettings.extraChores);
  const [savingExtras, setSavingExtras] = useState(false);

  useEffect(() => {
    setMorningReminderTime(
      buildReminderTime(
        normalizedSettings.morningReminderHour,
        normalizedSettings.morningReminderMinute
      )
    );
    setFinalReminderLeadMinutes(normalizedSettings.finalReminderLeadMinutes);
  }, [
    normalizedSettings.finalReminderLeadMinutes,
    normalizedSettings.morningReminderHour,
    normalizedSettings.morningReminderMinute,
  ]);

  const membersByUid = useMemo(() => {
    const map = new Map<string, Profile>();
    familyMembers.forEach((member) => {
      map.set(member.uid, member);
    });
    return map;
  }, [familyMembers]);

  const childRecipients = useMemo(
    () => familyMembers.filter((member) => member.role === 'child'),
    [familyMembers]
  );

  const openChores = useMemo(() => {
    return chores
      .filter((chore) => isOpenChore(chore.status))
      .sort((a, b) => {
        const aDueAt = getDueDate(a)?.getTime() ?? Infinity;
        const bDueAt = getDueDate(b)?.getTime() ?? Infinity;
        return aDueAt - bDueAt;
      });
  }, [chores]);

  const getAssignedMember = (chore: Chore) => {
    if (chore.assignedToUid) {
      return membersByUid.get(chore.assignedToUid) || null;
    }
    return familyMembers.find((member) => namesMatch(member.displayName, chore.assignedTo)) || null;
  };

  const getChoreRecipients = (chore: Chore) => {
    if (chore.isBounty) {
      return childRecipients;
    }

    const assignedMember = getAssignedMember(chore);
    if (!assignedMember || assignedMember.role !== 'child') return [];
    return [assignedMember];
  };

  const currentTimeKey = `${normalizedSettings.morningReminderHour}:${normalizedSettings.morningReminderMinute}`;
  const selectedTimeKey = `${morningReminderTime.getHours()}:${morningReminderTime.getMinutes()}`;
  const hasSettingsChanges =
    currentTimeKey !== selectedTimeKey ||
    normalizedSettings.finalReminderLeadMinutes !== finalReminderLeadMinutes;

  const handleSaveSettings = async () => {
    if (!profile.familyCode) {
      Alert.alert('Missing Family Code', 'Unable to save reminder settings right now.');
      return;
    }

    setSaving(true);
    try {
      const reminderSettings = normalizeReminderSettings({
        morningReminderHour: morningReminderTime.getHours(),
        morningReminderMinute: morningReminderTime.getMinutes(),
        finalReminderLeadMinutes,
      });

      await setDoc(
        doc(collection(db, 'families'), profile.familyCode),
        {
          familyCode: profile.familyCode,
          reminderSettings,
          updatedAt: serverTimestamp(),
          updatedByUid: profile.uid,
          updatedByName: profile.displayName,
        },
        { merge: true }
      );

      triggerHapticSuccess();
      Alert.alert('Saved', 'Reminder settings updated.');
    } catch (error: any) {
      console.error('Save reminder settings error:', error);
      Alert.alert('Save Failed', error?.message || 'Unable to update reminder settings.');
    } finally {
      setSaving(false);
    }
  };

  // Saves right away, like a settings toggle should.
  const saveExtraSettings = async (next: { dailyLimit?: number; disabledUids?: string[] }) => {
    if (!profile.familyCode) return;
    setSavingExtras(true);
    try {
      await setDoc(
        doc(collection(db, 'families'), profile.familyCode),
        {
          familyCode: profile.familyCode,
          extraChores: normalizeExtraChoreSettings({ ...extraSettings, ...next }),
          updatedAt: serverTimestamp(),
          updatedByUid: profile.uid,
          updatedByName: profile.displayName,
        },
        { merge: true }
      );
    } catch (error: unknown) {
      console.error('Save extra chore settings error:', error);
      Alert.alert('Save Failed', error instanceof Error ? error.message : 'Unable to update extra chore settings.');
    } finally {
      setSavingExtras(false);
    }
  };

  const toggleKidExtras = (uid: string, allowed: boolean) => {
    const disabled = new Set(extraSettings.disabledUids);
    if (allowed) disabled.delete(uid); else disabled.add(uid);
    void saveExtraSettings({ disabledUids: Array.from(disabled) });
  };

  const sendReminderForChore = async (chore: Chore) => {
    const recipients = getChoreRecipients(chore);
    if (!recipients.length) {
      Alert.alert('No Recipient', 'This chore is not assigned to an eligible child.');
      return;
    }

    setSendingKey(chore.id);
    try {
      const delivery = await sendChoreReminders([chore.id]);
      triggerHapticSuccess();
      Alert.alert(
        'Reminder Sent',
        `Sent ${delivery.accepted} reminder notification${delivery.accepted === 1 ? '' : 's'}` +
          (delivery.failed ? `; ${delivery.failed} failed.` : '.')
      );
    } catch (error: any) {
      console.error('Send chore reminder error:', error);
      Alert.alert('Send Failed', error?.message || 'Unable to send reminder.');
    } finally {
      setSendingKey(null);
    }
  };

  const sendBulkReminders = async () => {
    if (!openChores.length) {
      Alert.alert('Nothing To Send', 'There are no open chores to remind anyone about.');
      return;
    }

    setSendingKey('all');
    try {
      const delivery = await sendChoreReminders(openChores.map((chore) => chore.id));
      triggerHapticSuccess();
      Alert.alert(
        'Reminders Sent',
        `Sent ${delivery.accepted} reminder notification${delivery.accepted === 1 ? '' : 's'}` +
          (delivery.failed ? `; ${delivery.failed} failed.` : '.')
      );
    } catch (error: any) {
      console.error('Send all reminders error:', error);
      Alert.alert('Send Failed', error?.message || 'Unable to send reminders.');
    } finally {
      setSendingKey(null);
    }
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <Text style={styles.eyebrow}>FAMILY HUB</Text>
      <Text style={styles.title}>Parent settings</Text>

      <InviteCard familyCode={profile.familyCode} />

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>Extra chores</Text>
        <Text style={styles.helperText}>
          Kids can turn in chores nobody assigned, like taking the trash out on their own. They show up on Review marked
          Extra, and no points move until you approve.
        </Text>
        {childRecipients.length ? childRecipients.map((child) => {
          const allowed = !extraSettings.disabledUids.includes(child.uid);
          return (
            <View key={child.uid} style={styles.choreRow}>
              <Avatar uid={child.uid} name={child.displayName} size={32} />
              <View style={styles.choreCopy}>
                <Text style={styles.choreTitle}>{child.displayName}</Text>
                <Text style={styles.choreMeta}>{allowed ? 'Allow extra chores' : 'Extra chores off'}</Text>
              </View>
              <Switch
                accessibilityLabel={`Allow extra chores for ${child.displayName}`}
                value={allowed}
                disabled={savingExtras}
                onValueChange={(value) => toggleKidExtras(child.uid, value)}
                trackColor={{ true: colors.primary, false: colors.track }}
                thumbColor={colors.white}
              />
            </View>
          );
        }) : <Text style={styles.emptyText}>Invite a kid to turn this on.</Text>}
        <Text style={styles.inputLabel}>Most extras per kid each day</Text>
        <View style={styles.chipRow}>
          {EXTRA_DAILY_LIMIT_OPTIONS.map((limit) => {
            const active = extraSettings.dailyLimit === limit;
            return (
              <TouchableOpacity
                key={limit}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                style={[styles.chip, active && styles.chipActive]}
                disabled={savingExtras || active}
                onPress={() => void saveExtraSettings({ dailyLimit: limit })}
              >
                <Text style={[styles.chipText, active && styles.chipTextActive]}>{limit}</Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>Reminder Schedule</Text>
        <Text style={styles.helperText}>
          These reminder times sync to family devices and control the local alerts children see for open chores.
        </Text>

        <Text style={styles.inputLabel}>Morning reminder</Text>
        <TouchableOpacity style={styles.timeButton} onPress={() => setShowTimePicker(true)}>
          <Ionicons name="alarm-outline" size={20} color={colors.primaryDark} />
          <Text style={styles.timeButtonText}>{formatTimeLabel(morningReminderTime)}</Text>
        </TouchableOpacity>
        {showTimePicker ? (
          <DateTimePicker
            value={morningReminderTime}
            mode="time"
            display={Platform.OS === 'ios' ? 'spinner' : 'default'}
            onValueChange={(_, nextValue) => {
              if (Platform.OS !== 'ios') {
                setShowTimePicker(false);
              }
              setMorningReminderTime(nextValue);
            }}
            onDismiss={() => {
              if (Platform.OS !== 'ios') {
                setShowTimePicker(false);
              }
            }}
          />
        ) : null}
        {showTimePicker && Platform.OS === 'ios' ? (
          <TouchableOpacity style={styles.inlineLink} onPress={() => setShowTimePicker(false)}>
            <Text style={styles.inlineLinkText}>Done</Text>
          </TouchableOpacity>
        ) : null}

        <Text style={styles.inputLabel}>Final reminder</Text>
        <View style={styles.chipRow}>
          {REMINDER_LEAD_OPTIONS.map((option) => (
            <TouchableOpacity
              key={option}
              style={[styles.chip, finalReminderLeadMinutes === option && styles.chipActive]}
              onPress={() => setFinalReminderLeadMinutes(option)}
            >
              <Text
                style={[
                  styles.chipText,
                  finalReminderLeadMinutes === option && styles.chipTextActive,
                ]}
              >
                {formatReminderLeadMinutes(option)}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        <TouchableOpacity
          style={[styles.primaryBtn, (!hasSettingsChanges || saving) && styles.disabledBtn]}
          onPress={handleSaveSettings}
          disabled={!hasSettingsChanges || saving}
        >
          {saving ? (
            <ActivityIndicator color={colors.white} />
          ) : (
            <Text style={styles.primaryBtnText}>Save Reminder Settings</Text>
          )}
        </TouchableOpacity>

        <Text style={styles.subtleNote}>
          Updated reminder times take effect the next time each family device syncs the app.
        </Text>
      </View>

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>Manual Push Reminders</Text>
        <Text style={styles.helperText}>
          Re-send a push notification for any open chore or send a bulk nudge to everyone with pending work.
        </Text>

        <TouchableOpacity
          style={[styles.primaryBtn, sendingKey === 'all' && styles.disabledBtn]}
          onPress={sendBulkReminders}
          disabled={sendingKey === 'all' || !openChores.length}
        >
          {sendingKey === 'all' ? (
            <ActivityIndicator color={colors.white} />
          ) : (
            <Text style={styles.primaryBtnText}>Remind Everyone With Open Chores</Text>
          )}
        </TouchableOpacity>

        {openChores.length ? (
          openChores.map((chore) => {
            const recipients = getChoreRecipients(chore);
            const assigneeLabel = chore.isBounty
              ? 'Bounty for all children'
              : getAssignedMember(chore)?.displayName || chore.assignedTo || 'Unassigned';

            return (
              <View key={chore.id} style={styles.choreRow}>
                <View style={styles.choreCopy}>
                  <Text style={styles.choreTitle}>{chore.title}</Text>
                  <Text style={styles.choreMeta}>
                    {assigneeLabel} · {formatDueLabel(chore)}
                  </Text>
                </View>
                <TouchableOpacity
                  style={[
                    styles.secondaryBtn,
                    (!recipients.length || sendingKey === chore.id) && styles.secondaryBtnDisabled,
                  ]}
                  onPress={() => sendReminderForChore(chore)}
                  disabled={!recipients.length || sendingKey === chore.id}
                >
                  {sendingKey === chore.id ? (
                    <ActivityIndicator color={colors.primaryDark} size="small" />
                  ) : (
                    <Text style={styles.secondaryBtnText}>
                      {recipients.length ? 'Send' : 'No Device'}
                    </Text>
                  )}
                </TouchableOpacity>
              </View>
            );
          })
        ) : (
          <Text style={styles.emptyText}>No open chores need reminders right now.</Text>
        )}
      </View>
      <AppVersionInfo />
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.ground },
  content: { paddingHorizontal: 20, paddingTop: 24, paddingBottom: 120 },
  eyebrow: text.eyebrow,
  title: text.screenTitle,
  card: {
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    padding: 18,
    marginTop: 16,
    ...cardShadow,
  },
  sectionTitle: text.sectionTitle,
  helperText: { ...text.meta, marginTop: 6, fontSize: 14, lineHeight: 20 },
  inputLabel: { ...text.label, marginTop: 18 },
  timeButton: {
    ...field,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  timeButtonText: { fontFamily: fonts.display, fontSize: 18, color: colors.ink },
  inlineLink: { alignSelf: 'flex-end', marginTop: 8, minHeight: 36, justifyContent: 'center' },
  inlineLinkText: { color: colors.primaryDark, fontFamily: fonts.bodyHeavy },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    paddingHorizontal: 14,
    minHeight: 42,
    justifyContent: 'center',
    borderRadius: radii.pill,
    backgroundColor: colors.ground,
    borderWidth: 2,
    borderColor: colors.line,
  },
  chipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipText: { color: colors.inkMuted, fontFamily: fonts.bodyHeavy, fontSize: 14 },
  chipTextActive: { color: colors.white },
  primaryBtn: {
    marginTop: 20,
    backgroundColor: colors.primary,
    borderRadius: 16,
    minHeight: 52,
    paddingHorizontal: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  disabledBtn: { backgroundColor: colors.inkFaint },
  primaryBtnText: { color: colors.white, fontFamily: fonts.displayBold, fontSize: 17, textAlign: 'center' },
  subtleNote: { ...text.meta, marginTop: 12, fontSize: 12, lineHeight: 18 },
  choreRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingVertical: 12,
    borderTopWidth: 1,
    borderTopColor: colors.line,
    marginTop: 12,
  },
  choreCopy: { flex: 1 },
  choreTitle: { fontFamily: fonts.bodyHeavy, fontSize: 15, color: colors.ink },
  choreMeta: { ...text.meta, marginTop: 2 },
  secondaryBtn: {
    minWidth: 86,
    minHeight: 42,
    paddingHorizontal: 16,
    justifyContent: 'center',
    borderRadius: 14,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
  },
  secondaryBtnDisabled: { backgroundColor: colors.track },
  secondaryBtnText: { color: colors.primaryDark, fontFamily: fonts.bodyHeavy },
  emptyText: { ...text.meta, marginTop: 16, fontStyle: 'italic' },
});
