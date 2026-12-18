import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Image, RefreshControl, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Chore, Profile } from '../types';
import { Avatar } from '../components/Avatar';
import { cardShadow, colors, fonts, radii, text } from '../theme';
import { namesMatch } from '../utils/nameMatch';
import { toDate } from '../utils/date';

interface ParentDashboardProps {
  profile: Profile;
  chores: Chore[];
  /** Scheduled chores the kids never turned in (status "missed"). */
  missedChores?: Chore[];
  onGiveLateCredit?: (chore: Chore) => Promise<void>;
  familyMembers: Profile[];
  onPressChore: (chore: Chore) => void;
  onApprove: (chore: Chore) => Promise<void>;
  /** Approve a kid's extra chore for the points the parent picked. */
  onApproveExtra?: (chore: Chore, points: number) => Promise<void>;
  onDeclineExtra?: (chore: Chore) => Promise<void>;
  decidingChoreId?: string | null;
  onOpenAssign?: () => void;
  /** Pull to refresh: re-read the family's chores from the server. */
  onRefresh?: () => Promise<void>;
}

const STATUS_CONFIG: Record<string, { color: string; label: string; order: number }> = {
  submitted: { color: colors.pointsInk, label: 'Awaiting review', order: 0 },
  redo: { color: colors.redo, label: 'Needs redo', order: 1 },
  in_progress: { color: colors.primaryDark, label: 'In progress', order: 2 },
  pending: { color: colors.inkMuted, label: 'Not started', order: 3 },
  approved: { color: colors.done, label: 'Approved', order: 4 },
};

const dueAtMs = (chore: Chore) => toDate(chore.dueAt)?.getTime() ?? Number.MAX_SAFE_INTEGER;

const formatDue = (chore: Chore) => {
  const dueAt = toDate(chore.dueAt);
  if (!dueAt) return 'No deadline';
  const now = new Date();
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const sameDay = (left: Date, right: Date) =>
    left.getFullYear() === right.getFullYear() && left.getMonth() === right.getMonth() && left.getDate() === right.getDate();
  if (dueAt.getTime() < now.getTime() && !sameDay(dueAt, now)) return `Overdue · ${dueAt.toLocaleDateString()}`;
  if (sameDay(dueAt, now)) return `Today · ${dueAt.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
  if (sameDay(dueAt, tomorrow)) return `Tomorrow · ${dueAt.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
  return dueAt.toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
};

const MISSED_WINDOW_DAYS = 7;

const localDateKey = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

/** The day a missed chore was meant for: its scheduled date, else its due date. */
const missedDay = (chore: Chore): Date | null => {
  if (chore.scheduledDate && /^\d{4}-\d{2}-\d{2}$/.test(chore.scheduledDate)) {
    const [year, month, day] = chore.scheduledDate.split('-').map(Number);
    return new Date(year, month - 1, day);
  }
  return toDate(chore.dueAt);
};

/**
 * When the chore was marked missed. A weekly chore is only marked missed when
 * the next week's copy starts, so the week counts from here, not from its day.
 */
const markedMissedAt = (chore: Chore): Date | null => toDate(chore.missedAt) || missedDay(chore);

/** Chores marked missed in the last week, newest first. Unclaimed bounties weren't anyone's to miss. */
export const missedThisWeek = (missedChores: Chore[], now: Date = new Date()) => {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - MISSED_WINDOW_DAYS);
  const startKey = localDateKey(start);
  return missedChores
    .filter((chore) => !(chore.isBounty && !chore.assignedToUid))
    .filter((chore) => {
      // A just-marked chore can arrive before its server timestamp resolves.
      if (chore.missedAt && !toDate(chore.missedAt)) return true;
      const markedAt = markedMissedAt(chore);
      return !!markedAt && localDateKey(markedAt) >= startKey;
    })
    .sort((left, right) => (missedDay(right)?.getTime() ?? 0) - (missedDay(left)?.getTime() ?? 0));
};

const sortChores = (left: Chore, right: Chore) => {
  const statusDifference = (STATUS_CONFIG[left.status]?.order ?? 9) - (STATUS_CONFIG[right.status]?.order ?? 9);
  if (statusDifference) return statusDifference;
  const dueDifference = dueAtMs(left) - dueAtMs(right);
  if (dueDifference) return dueDifference;
  return left.title.localeCompare(right.title, 'en');
};

export const ParentDashboard: React.FC<ParentDashboardProps> = ({
  profile,
  chores,
  missedChores = [],
  onGiveLateCredit,
  familyMembers,
  onPressChore,
  onApprove,
  onApproveExtra,
  onDeclineExtra,
  decidingChoreId,
  onOpenAssign,
  onRefresh,
}) => {
  const [nowMs, setNowMs] = useState(0);
  const [refreshing, setRefreshing] = useState(false);

  const handleRefresh = useCallback(async () => {
    if (!onRefresh) return;
    setRefreshing(true);
    setNowMs(Date.now());
    try {
      await onRefresh();
    } finally {
      setRefreshing(false);
    }
  }, [onRefresh]);
  // Points a parent picked for an extra chore before approving it.
  const [extraPoints, setExtraPoints] = useState<Record<string, number>>({});

  useEffect(() => {
    setNowMs(Date.now());
    const timer = setInterval(() => setNowMs(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);

  const submitted = useMemo(
    () => chores.filter((chore) => chore.status === 'submitted').sort(sortChores),
    [chores]
  );
  const myChores = useMemo(
    () => chores
      .filter((chore) => chore.status !== 'approved')
      .filter((chore) => chore.assignedToUid
        ? chore.assignedToUid === profile.uid
        : namesMatch(chore.assignedTo, profile.displayName))
      .sort(sortChores),
    [chores, profile.displayName, profile.uid]
  );
  const bounties = useMemo(
    () => chores
      .filter((chore) => chore.isBounty && !chore.assignedToUid && !['approved', 'submitted'].includes(chore.status))
      .sort(sortChores),
    [chores]
  );
  const childSections = useMemo(
    () => familyMembers
      .filter((member) => member.role === 'child')
      .map((member) => ({
        member,
        chores: chores
          .filter((chore) => !chore.isBounty && !chore.isExtra)
          .filter((chore) => chore.assignedToUid ? chore.assignedToUid === member.uid : namesMatch(chore.assignedTo, member.displayName))
          .sort(sortChores),
      }))
      .filter((section) => section.chores.length),
    [chores, familyMembers]
  );
  const missed = useMemo(() => missedThisWeek(missedChores), [missedChores]);
  const openChores = chores.filter((chore) => !['approved', 'submitted'].includes(chore.status));
  const overdueCount = openChores.filter((chore) => nowMs > 0 && dueAtMs(chore) < nowMs).length;

  const children = familyMembers.filter((member) => member.role === 'child');
  const memberFor = (uid?: string | null, name?: string | null) =>
    familyMembers.find((member) => (uid ? member.uid === uid : namesMatch(member.displayName, name || '')));
  const todayLabel = new Date().toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' });
  const headline = submitted.length
    ? `${submitted.length} ${submitted.length === 1 ? 'thing' : 'things'} to review`
    : 'All caught up';

  const renderRow = (chore: Chore, showPoints = false) => {
    const status = STATUS_CONFIG[chore.status] || STATUS_CONFIG.pending;
    return (
      <TouchableOpacity
        key={chore.id}
        accessibilityRole="button"
        accessibilityLabel={`Open ${chore.title}, ${status.label}`}
        style={styles.choreRow}
        onPress={() => onPressChore(chore)}
      >
        <View style={[styles.statusDot, { backgroundColor: chore.isBounty ? colors.bounty : status.color }]} />
        <View style={styles.choreCopy}>
          <Text style={styles.rowTitle}>{chore.title}</Text>
          <Text style={styles.rowMeta}>{formatDue(chore)}{showPoints ? ` · ${chore.points} pts` : ''}</Text>
        </View>
        {chore.isBounty ? (
          <Text style={styles.bountyPoints}>+{chore.points}</Text>
        ) : (
          <Text style={[styles.rowStatus, { color: status.color }]}>{status.label}</Text>
        )}
      </TouchableOpacity>
    );
  };

  return (
    <ScrollView
      testID="review-scroll"
      style={styles.container}
      contentContainerStyle={styles.content}
      refreshControl={onRefresh ? (
        <RefreshControl
          refreshing={refreshing}
          onRefresh={handleRefresh}
          colors={[colors.primary]}
          tintColor={colors.primary}
        />
      ) : undefined}
    >
      <View style={styles.header}>
        <View style={styles.headerCopy}>
          <Text style={styles.dateLabel}>{todayLabel}</Text>
          <Text style={styles.title}>{headline}</Text>
          {overdueCount > 0 ? (
            <View style={styles.overduePill}>
              <Ionicons name="time" size={14} color={colors.redo} />
              <Text style={styles.overdueText}>{overdueCount} overdue</Text>
            </View>
          ) : null}
        </View>
        {onOpenAssign ? (
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel="Assign a chore"
            style={styles.addButton}
            onPress={onOpenAssign}
          >
            <Ionicons name="add" size={26} color={colors.white} />
          </TouchableOpacity>
        ) : null}
      </View>

      {children.length ? (
        <View style={styles.kidsRow}>
          {children.map((member) => (
            <View key={member.uid} style={styles.kidCard}>
              <Avatar uid={member.uid} name={member.displayName} size={40} />
              <Text style={styles.kidName} numberOfLines={1}>{member.displayName}</Text>
              <Text style={styles.kidPoints}>{member.points || 0} pts</Text>
            </View>
          ))}
        </View>
      ) : null}

      {submitted.length ? submitted.map((chore) => {
        const busy = decidingChoreId === chore.id;
        const submitter = memberFor(chore.completedByUid || chore.assignedToUid, chore.completedBy || chore.assignedTo);
        const submitterName = chore.completedBy || chore.assignedTo || 'Someone';
        const photos = (chore.photoUrls || []).slice(0, 3);
        const isExtra = chore.isExtra === true;
        const needsPoints = isExtra && chore.extraSource === 'custom';
        const pickedPoints = extraPoints[chore.id] ?? (Number(chore.points) || 0);
        const setPicked = (value: number) =>
          setExtraPoints((current) => ({ ...current, [chore.id]: Math.max(0, Math.min(500, value)) }));
        return (
          <View key={chore.id} style={[styles.reviewCard, isExtra && styles.extraReviewCard]}>
            <View style={styles.reviewHeader}>
              <Avatar uid={submitter?.uid} name={submitterName} size={34} />
              <View style={styles.reviewCopy}>
                {isExtra ? (
                  <View style={styles.extraTag}>
                    <Ionicons name="star" size={12} color={colors.primaryDark} />
                    <Text style={styles.extraTagText}>EXTRA · NOT ASSIGNED</Text>
                  </View>
                ) : null}
                <Text style={styles.choreTitle}>{chore.title}</Text>
                <Text style={styles.choreMeta}>
                  {isExtra ? `${submitterName} did this on their own` : `${submitterName} · ${formatDue(chore)}`}
                </Text>
              </View>
              {isExtra ? null : (
                <View style={styles.pointsBadge}>
                  <Text style={styles.pointsBadgeText}>+{chore.points}</Text>
                </View>
              )}
            </View>
            {isExtra && chore.description ? <Text style={styles.extraNote}>&ldquo;{chore.description}&rdquo;</Text> : null}
            {photos.length ? (
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel={`View proof photos for ${chore.title}`}
                style={styles.photoRow}
                onPress={() => onPressChore(chore)}
              >
                {photos.map((url) => (
                  <Image key={url} source={{ uri: url }} style={styles.photo} />
                ))}
              </TouchableOpacity>
            ) : null}
            {isExtra && onApproveExtra ? (
              <>
                <View style={styles.pointsPicker}>
                  <Text style={styles.pointsPickerLabel}>{needsPoints ? 'How many points?' : 'Points'}</Text>
                  <TouchableOpacity
                    accessibilityRole="button"
                    accessibilityLabel="Fewer points"
                    style={styles.stepButton}
                    disabled={busy || pickedPoints <= 0}
                    onPress={() => setPicked(pickedPoints - 1)}
                  >
                    <Ionicons name="remove" size={20} color={colors.pointsInk} />
                  </TouchableOpacity>
                  <Text style={styles.pointsValue} accessibilityLabel={`${pickedPoints} points`}>{pickedPoints}</Text>
                  <TouchableOpacity
                    accessibilityRole="button"
                    accessibilityLabel="More points"
                    style={styles.stepButton}
                    disabled={busy}
                    onPress={() => setPicked(pickedPoints + 1)}
                  >
                    <Ionicons name="add" size={20} color={colors.pointsInk} />
                  </TouchableOpacity>
                </View>
                <View style={styles.reviewActions}>
                  <TouchableOpacity
                    accessibilityRole="button"
                    style={[styles.reviewButton, busy && styles.disabledButton]}
                    disabled={busy || !onDeclineExtra}
                    onPress={() => onDeclineExtra?.(chore)}
                  >
                    <Text style={styles.reviewButtonText}>Decline</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    accessibilityRole="button"
                    style={[styles.approveButton, (busy || (needsPoints && pickedPoints <= 0)) && styles.disabledButton]}
                    disabled={busy || (needsPoints && pickedPoints <= 0)}
                    onPress={() => onApproveExtra(chore, pickedPoints)}
                  >
                    {busy ? <ActivityIndicator color={colors.white} size="small" /> : (
                      <Text style={styles.approveButtonText}>
                        {needsPoints && pickedPoints <= 0 ? 'Pick points' : `Approve +${pickedPoints}`}
                      </Text>
                    )}
                  </TouchableOpacity>
                </View>
              </>
            ) : (
            <View style={styles.reviewActions}>
              <TouchableOpacity accessibilityRole="button" style={styles.reviewButton} onPress={() => onPressChore(chore)}>
                <Text style={styles.reviewButtonText}>Review / Redo</Text>
              </TouchableOpacity>
              <TouchableOpacity
                accessibilityRole="button"
                style={[styles.approveButton, busy && styles.disabledButton]}
                disabled={busy}
                onPress={() => onApprove(chore)}
              >
                {busy ? <ActivityIndicator color={colors.white} size="small" /> : <Text style={styles.approveButtonText}>Approve +{chore.points}</Text>}
              </TouchableOpacity>
            </View>
            )}
          </View>
        );
      }) : (
        <View style={styles.caughtUpCard}>
          <View style={styles.caughtUpIcon}>
            <Ionicons name="checkmark-done" size={26} color={colors.white} />
          </View>
          <Text style={styles.caughtUpText}>Nothing is waiting for review.</Text>
        </View>
      )}

      {myChores.length ? (
        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionTitle}>My Chores</Text>
            <Text style={styles.sectionCount}>{myChores.length}</Text>
          </View>
          {myChores.map((chore) => renderRow(chore, true))}
        </View>
      ) : null}

      <Text style={styles.groupTitle}>Required chores</Text>
      {childSections.length ? childSections.map(({ member, chores: memberChores }) => (
        <View key={member.uid} style={styles.section}>
          <View style={styles.childHeader}>
            <Avatar uid={member.uid} name={member.displayName} size={32} />
            <View style={styles.childCopy}>
              <Text style={styles.childName}>{member.displayName}</Text>
              <Text style={styles.childConsistency}>
                {member.weeklyConsistency?.completedDays?.length || 0}/{member.weeklyConsistency?.goalDays || 5} streak days
              </Text>
            </View>
            <Text style={styles.sectionCount}>{memberChores.length} chores</Text>
          </View>
          {memberChores.map((chore) => renderRow(chore))}
        </View>
      )) : <Text style={styles.emptyText}>No required chores assigned yet.</Text>}

      {missed.length ? (
        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <View style={styles.missedTitleRow}>
              <Ionicons name="calendar-clear-outline" size={18} color={colors.inkMuted} />
              <Text style={styles.sectionTitle}>Missed this week</Text>
            </View>
            <Text style={styles.sectionCount}>{missed.length}</Text>
          </View>
          <Text style={styles.missedHint}>Repeating chores that weren&apos;t turned in before the next one came up.</Text>
          {missed.map((chore) => {
            const member = memberFor(chore.assignedToUid, chore.assignedTo);
            const name = member?.displayName || chore.assignedTo || 'Someone';
            const day = missedDay(chore);
            const busy = decidingChoreId === chore.id;
            return (
              <View key={chore.id} style={styles.choreRow}>
                <Avatar uid={member?.uid || chore.assignedToUid} name={name} size={28} />
                <View style={[styles.choreCopy, styles.missedCopy]}>
                  <Text style={styles.rowTitle} numberOfLines={1}>{chore.title}</Text>
                  <Text style={styles.rowMeta}>
                    {name} · {day ? day.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' }) : 'Earlier'}
                  </Text>
                </View>
                {onGiveLateCredit && (chore.assignedToUid || member) ? (
                  <TouchableOpacity
                    accessibilityRole="button"
                    accessibilityLabel={`Mark ${chore.title} done late and give ${name} ${chore.points} points`}
                    style={[styles.lateButton, busy && styles.disabledButton]}
                    disabled={busy}
                    onPress={() => onGiveLateCredit(chore)}
                  >
                    {busy ? (
                      <ActivityIndicator color={colors.done} size="small" />
                    ) : (
                      <Text style={styles.lateButtonText}>Done late +{chore.points}</Text>
                    )}
                  </TouchableOpacity>
                ) : null}
              </View>
            );
          })}
        </View>
      ) : null}

      <View style={[styles.section, styles.bountySection]}>
        <View style={styles.sectionHeader}>
          <Text style={[styles.sectionTitle, styles.bountyTitle]}>Optional Bounties</Text>
          <Text style={styles.bountyCount}>{bounties.length}</Text>
        </View>
        {bounties.length ? bounties.map((chore) => renderRow(chore)) : <Text style={styles.emptyText}>No optional bounties right now.</Text>}
      </View>
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.ground },
  content: { paddingHorizontal: 20, paddingTop: 24, paddingBottom: 32 },
  header: { flexDirection: 'row', alignItems: 'flex-start', marginBottom: 14 },
  headerCopy: { flex: 1 },
  dateLabel: { ...text.meta, fontSize: 14 },
  title: text.screenTitle,
  overduePill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 4,
    backgroundColor: colors.redoSoft,
    borderRadius: radii.pill,
    paddingHorizontal: 10,
    paddingVertical: 3,
    marginTop: 6,
  },
  overdueText: { fontFamily: fonts.bodyHeavy, fontSize: 13, color: colors.redo },
  addButton: {
    width: 48,
    height: 48,
    borderRadius: 16,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 12,
  },

  kidsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginBottom: 14 },
  kidCard: {
    flexGrow: 1,
    flexBasis: 96,
    backgroundColor: colors.surface,
    borderRadius: radii.md,
    padding: 10,
    alignItems: 'center',
    ...cardShadow,
  },
  kidName: { fontFamily: fonts.bodyHeavy, fontSize: 14, color: colors.ink, marginTop: 4 },
  kidPoints: { fontFamily: fonts.bodyHeavy, fontSize: 13, color: colors.pointsInk },

  reviewCard: { backgroundColor: colors.surface, borderRadius: radii.lg, padding: 14, marginBottom: 12, ...cardShadow },
  extraReviewCard: { borderWidth: 2, borderColor: colors.primarySoft },
  extraTag: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 4,
    backgroundColor: colors.primarySoft,
    borderRadius: radii.pill,
    paddingHorizontal: 8,
    paddingVertical: 2,
    marginBottom: 3,
  },
  extraTagText: { fontFamily: fonts.bodyHeavy, fontSize: 11, letterSpacing: 0.5, color: colors.primaryDark },
  extraNote: { ...text.body, fontSize: 14, color: colors.inkMuted, marginTop: 10 },
  pointsPicker: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.pointsSofter,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 6,
    marginTop: 12,
  },
  pointsPickerLabel: { flex: 1, fontFamily: fonts.bodyHeavy, fontSize: 14, color: colors.pointsInk },
  stepButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.pointsSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pointsValue: { fontFamily: fonts.displayBold, fontSize: 22, color: colors.pointsInk, minWidth: 48, textAlign: 'center' },
  reviewHeader: { flexDirection: 'row', alignItems: 'center' },
  reviewCopy: { flex: 1, marginHorizontal: 10 },
  choreTitle: { fontFamily: fonts.bodyHeavy, fontSize: 16, color: colors.ink },
  choreMeta: text.meta,
  pointsBadge: { backgroundColor: colors.pointsSoft, borderRadius: radii.pill, paddingHorizontal: 10, paddingVertical: 4 },
  pointsBadgeText: { fontFamily: fonts.displayBold, fontSize: 15, color: colors.pointsInk },
  photoRow: { flexDirection: 'row', gap: 8, marginTop: 12 },
  photo: { flex: 1, height: 96, borderRadius: 14, backgroundColor: colors.primarySoft },
  reviewActions: { flexDirection: 'row', gap: 8, marginTop: 12 },
  reviewButton: {
    flex: 1,
    height: 46,
    borderRadius: 14,
    borderWidth: 2,
    borderColor: colors.redoBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  reviewButtonText: { fontFamily: fonts.bodyHeavy, fontSize: 15, color: colors.redo },
  approveButton: {
    flex: 1.6,
    height: 46,
    borderRadius: 14,
    backgroundColor: colors.done,
    alignItems: 'center',
    justifyContent: 'center',
  },
  approveButtonText: { fontFamily: fonts.displayBold, fontSize: 17, color: colors.white },
  disabledButton: { opacity: 0.6 },

  caughtUpCard: { alignItems: 'center', backgroundColor: colors.doneSoft, borderRadius: radii.lg, paddingVertical: 20 },
  caughtUpIcon: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: colors.done,
    alignItems: 'center',
    justifyContent: 'center',
  },
  caughtUpText: { fontFamily: fonts.bodyHeavy, fontSize: 15, color: colors.done, marginTop: 8 },

  groupTitle: { ...text.sectionTitle, marginTop: 22, marginBottom: 2 },
  section: { backgroundColor: colors.surface, borderRadius: radii.lg, padding: 14, marginTop: 12, ...cardShadow },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 },
  sectionTitle: { fontFamily: fonts.display, fontSize: 18, color: colors.ink },
  sectionCount: text.meta,
  emptyText: { ...text.meta, fontStyle: 'italic', marginTop: 12 },
  childHeader: { flexDirection: 'row', alignItems: 'center', marginBottom: 4 },
  childCopy: { flex: 1, marginLeft: 10 },
  childName: { fontFamily: fonts.bodyHeavy, fontSize: 16, color: colors.ink },
  childConsistency: { ...text.meta, fontSize: 12 },
  choreRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 11, borderTopWidth: 1, borderTopColor: colors.line, minHeight: 44 },
  statusDot: { width: 10, height: 10, borderRadius: 5, marginRight: 10 },
  choreCopy: { flex: 1 },
  rowTitle: { fontFamily: fonts.bodyBold, fontSize: 15, color: colors.ink },
  rowMeta: { ...text.meta, fontSize: 12, marginTop: 2 },
  rowStatus: { fontFamily: fonts.bodyHeavy, fontSize: 12, marginLeft: 8 },
  missedTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  missedHint: { ...text.meta, fontSize: 12, marginBottom: 6 },
  missedCopy: { marginLeft: 10 },
  lateButton: {
    minHeight: 36,
    borderRadius: radii.pill,
    borderWidth: 2,
    borderColor: colors.done,
    paddingHorizontal: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 8,
  },
  lateButtonText: { fontFamily: fonts.bodyHeavy, fontSize: 13, color: colors.done },
  bountySection: { backgroundColor: colors.bountySoft },
  bountyTitle: { color: colors.bountyInk },
  bountyCount: { fontFamily: fonts.bodyHeavy, fontSize: 14, color: colors.bountyInk },
  bountyPoints: { fontFamily: fonts.displayBold, fontSize: 15, color: colors.bountyInk, marginLeft: 8 },
});
