import React, { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { CalendarEvent, Chore, Profile, Reward, Routine, RoutineCompletion } from '../types';
import { ChoreCard } from '../components/ChoreCard';
import { TodayPlannerCard } from '../components/TodayPlannerCard';
import { ChoreDateScope, isDueInScope, toDate } from '../utils/date';
import { namesMatch } from '../utils/nameMatch';
import { buildWeeklyConsistency, dateKey } from '../utils/schedule';
import { choreIcon } from '../utils/choreIcon';
import { Avatar } from '../components/Avatar';
import { cardShadow, colors, fonts, radii, text } from '../theme';

interface ChildDashboardProps {
  profile: Profile;
  chores: Chore[];
  rewards: Reward[];
  familyMembers: Profile[];
  routines: Routine[];
  routineCompletions: RoutineCompletion[];
  calendarEvents: CalendarEvent[];
  scope: ChoreDateScope;
  onPressChore: (chore: Chore) => void;
  onOpenPlanner: () => void;
  /** Kids tap their picture to see their account and sign out. */
  onOpenAccount?: () => void;
  /** This kid's extra chores, including declined ones. */
  extraChores?: Chore[];
  /** Shows the "I did a chore" button when set. */
  onOpenExtraChore?: () => void;
}

const extraStatus = (chore: Chore) => {
  if (chore.status === 'approved') return { label: `Approved +${chore.points}`, color: colors.done, bg: colors.doneSoft, icon: 'checkmark-circle' as const };
  if (chore.status === 'declined') return { label: 'Not this time', color: colors.inkMuted, bg: colors.track, icon: 'close-circle' as const };
  return { label: 'Waiting for a parent', color: colors.pointsInk, bg: colors.pointsSofter, icon: 'time' as const };
};

const FINISHED_STATUSES = new Set(['submitted', 'approved']);

const statusOrder: Record<string, number> = {
  redo: 0,
  in_progress: 1,
  pending: 2,
  submitted: 3,
  approved: 4,
};

// Picks which chores make "Today's 3": redos first, then by due time. Finishing a
// chore doesn't change its place, so the three stay put while the kid works.
const sortByDue = (left: Chore, right: Chore) => {
  const redoDifference = Number(right.status === 'redo') - Number(left.status === 'redo');
  if (redoDifference) return redoDifference;
  const leftDue = toDate(left.dueAt)?.getTime() ?? Number.MAX_SAFE_INTEGER;
  const rightDue = toDate(right.dueAt)?.getTime() ?? Number.MAX_SAFE_INTEGER;
  if (leftDue !== rightDue) return leftDue - rightDue;
  return left.title.localeCompare(right.title, 'en');
};

const sortRequiredChores = (left: Chore, right: Chore) => {
  const statusDifference = (statusOrder[left.status] ?? 9) - (statusOrder[right.status] ?? 9);
  if (statusDifference) return statusDifference;
  const leftDue = toDate(left.dueAt)?.getTime() ?? Number.MAX_SAFE_INTEGER;
  const rightDue = toDate(right.dueAt)?.getTime() ?? Number.MAX_SAFE_INTEGER;
  if (leftDue !== rightDue) return leftDue - rightDue;
  return left.title.localeCompare(right.title, 'en');
};

const friendlyDue = (chore: Chore) => {
  const dueAt = toDate(chore.dueAt);
  if (!dueAt) return 'No deadline';
  const now = new Date();
  if (dueAt.getTime() < now.getTime()) return 'Ready now';
  return `Due ${dueAt.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
};

export const ChildDashboard: React.FC<ChildDashboardProps> = ({
  profile,
  chores,
  rewards,
  familyMembers,
  routines,
  routineCompletions,
  calendarEvents,
  scope,
  onPressChore,
  onOpenPlanner,
  onOpenAccount,
  extraChores = [],
  onOpenExtraChore,
}) => {
  const [bountiesOpen, setBountiesOpen] = useState(false);
  const [hiddenChoreIds, setHiddenChoreIds] = useState<Record<string, true>>({});

  const currentMember = familyMembers.find((member) => member.uid === profile.uid) || profile;
  const consistency = buildWeeklyConsistency(currentMember.weeklyConsistency);
  const pinnedReward = rewards.find((reward) => reward.id === currentMember.pinnedRewardId) || null;
  const rewardProgress = pinnedReward
    ? Math.min(100, Math.round(((currentMember.points || 0) / pinnedReward.points) * 100))
    : 0;

  const assignedRequired = useMemo(
    () => chores
      .filter((chore) => !chore.isBounty && chore.required !== false)
      .filter((chore) => chore.assignedToUid ? chore.assignedToUid === profile.uid : namesMatch(chore.assignedTo, profile.displayName))
      .filter((chore) => isDueInScope(chore.dueAt, scope))
      .sort(scope === 'today' ? sortByDue : sortRequiredChores),
    [chores, profile.uid, profile.displayName, scope]
  );

  const bounties = useMemo(
    () => chores
      .filter((chore) => chore.isBounty)
      .filter((chore) => !chore.assignedToUid)
      .filter((chore) => !FINISHED_STATUSES.has(chore.status))
      .filter((chore) => isDueInScope(chore.dueAt, scope))
      .sort((left, right) => left.title.localeCompare(right.title, 'en')),
    [chores, scope]
  );

  const todayKey = dateKey(new Date());
  const extrasToday = useMemo(
    () => extraChores
      .filter((chore) => chore.assignedToUid === profile.uid)
      .filter((chore) => chore.extraDateKey === todayKey || chore.status === 'submitted')
      .sort((left, right) => (toDate(right.createdAt)?.getTime() ?? Number.MAX_SAFE_INTEGER) - (toDate(left.createdAt)?.getTime() ?? Number.MAX_SAFE_INTEGER)),
    [extraChores, profile.uid, todayKey]
  );

  const dailyThree = assignedRequired.slice(0, 3);
  const dailyFinishedCount = dailyThree.filter((chore) => FINISHED_STATUSES.has(chore.status)).length;
  const unfinished = (list: Chore[]) => list.filter((chore) => !FINISHED_STATUSES.has(chore.status)).sort(sortRequiredChores);
  // Next Up comes from the three first; once they're done, from the extra required chores.
  const nextChore = unfinished(dailyThree)[0] || unfinished(assignedRequired.slice(3))[0] || null;
  const remainingDailyCards = dailyThree.filter((chore) => chore.id !== nextChore?.id && !hiddenChoreIds[chore.id]);
  const additionalRequired = assignedRequired.slice(3).filter((chore) => chore.id !== nextChore?.id && !hiddenChoreIds[chore.id]);
  const requiredComplete = assignedRequired.every((chore) => FINISHED_STATUSES.has(chore.status));
  const dailyTotal = dailyThree.length;
  const dailyProgress = dailyTotal ? Math.round((dailyFinishedCount / dailyTotal) * 100) : 100;

  const hideChore = (id: string) => {
    setHiddenChoreIds((current) => current[id] ? current : { ...current, [id]: true });
  };

  const renderChoreCard = (chore: Chore) => (
    <ChoreCard
      key={chore.id}
      chore={chore}
      onPress={() => onPressChore(chore)}
      onCelebrationComplete={() => hideChore(chore.id)}
    />
  );

  const todayLabel = new Date().toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' });
  const pointsToGoal = pinnedReward ? Math.max(0, pinnedReward.points - (currentMember.points || 0)) : 0;
  const streakDays = consistency.completedDays.length;
  const bountyPoints = bounties.reduce((total, chore) => total + (Number(chore.points) || 0), 0);
  const streakSegments = Array.from({ length: consistency.goalDays }, (_, index) => index < streakDays);

  const header = (
    <View style={styles.header}>
      {onOpenAccount ? (
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Your account" onPress={onOpenAccount}>
          <Avatar uid={profile.uid} name={profile.displayName} size={48} />
        </TouchableOpacity>
      ) : (
        <Avatar uid={profile.uid} name={profile.displayName} size={48} />
      )}
      <View style={styles.headerCopy}>
        <Text style={styles.dateLabel}>{todayLabel}</Text>
        <Text style={styles.greeting} numberOfLines={1}>
          {scope === 'week' ? 'Your week' : `Hi, ${profile.displayName}!`}
        </Text>
      </View>
      <View style={styles.pointsPill} accessibilityLabel={`${currentMember.points || 0} points`}>
        <Ionicons name="star" size={18} color={colors.points} />
        <Text style={styles.pointsPillText}>{currentMember.points || 0}</Text>
      </View>
    </View>
  );

  if (scope === 'week') {
    return (
      <ScrollView style={styles.container} contentContainerStyle={styles.content}>
        {header}
        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>Required</Text>
          <Text style={styles.sectionCount}>{assignedRequired.length} this week</Text>
        </View>
        {assignedRequired.length ? assignedRequired.filter((chore) => !hiddenChoreIds[chore.id]).map(renderChoreCard) : (
          <Text style={styles.emptyText}>No required chores in the next seven days.</Text>
        )}
        <View style={styles.bountySection}>
          <TouchableOpacity accessibilityRole="button" style={styles.bountyHeader} onPress={() => setBountiesOpen((current) => !current)}>
            <View style={styles.bountyIcon}>
              <Ionicons name="trophy" size={18} color={colors.white} />
            </View>
            <View style={styles.bountyCopy}>
              <Text style={styles.bountyTitle}>Optional Bounties</Text>
              <Text style={styles.bountyText}>{bounties.length} available</Text>
            </View>
            <Text style={styles.bountyLink}>{bountiesOpen ? 'Hide' : `Show ${bounties.length}`}</Text>
          </TouchableOpacity>
          {bountiesOpen ? <View style={styles.bountyList}>{bounties.map(renderChoreCard)}</View> : null}
        </View>
      </ScrollView>
    );
  }

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      {header}

      <View style={styles.motivationRow}>
        <View style={styles.motivationCard}>
          <Text style={styles.eyebrow}>SAVING FOR</Text>
          {pinnedReward ? (
            <>
              <View style={styles.goalRow}>
                <View style={styles.ring} accessibilityLabel={`${rewardProgress} percent of goal`}>
                  <Text style={styles.ringLabel}>{rewardProgress}%</Text>
                </View>
                <Text style={styles.rewardTitle} numberOfLines={3}>{pinnedReward.title}</Text>
              </View>
              <View style={styles.goalTrack}>
                <View style={[styles.goalFill, { width: `${rewardProgress}%` }]} />
              </View>
              <Text style={styles.motivationHelper}>
                {pointsToGoal ? `${pointsToGoal} more points` : 'Ready to ask for it!'}
              </Text>
            </>
          ) : (
            <Text style={styles.motivationHelper}>Pin a reward in the Store to track it here.</Text>
          )}
        </View>
        <View style={styles.motivationCard}>
          <Text style={styles.eyebrow}>STREAK</Text>
          <View style={styles.streakRow}>
            <Ionicons name="flame" size={30} color={colors.streak} />
            <Text style={styles.streakValue}>{streakDays} {streakDays === 1 ? 'day' : 'days'}</Text>
          </View>
          <View style={styles.streakSegments}>
            {streakSegments.map((filled, index) => (
              <View key={index} style={[styles.streakSegment, filled && styles.streakSegmentFilled]} />
            ))}
          </View>
          <Text style={styles.motivationHelper}>
            {consistency.bonusAwarded
              ? `Bonus earned: +${consistency.bonusPoints}`
              : `${Math.max(0, consistency.goalDays - streakDays)} more = +${consistency.bonusPoints}`}
          </Text>
        </View>
      </View>

      <View style={styles.sectionHeader}>
        <Text style={styles.sectionTitle}>Today&apos;s {dailyTotal || 3}</Text>
        <Text style={styles.doneCount}>{dailyFinishedCount} of {dailyTotal || 0} done</Text>
      </View>
      <View style={styles.progressTrack}>
        <View style={[styles.progressFill, { width: `${dailyProgress}%` }]} />
      </View>

      {nextChore ? (
        <View style={[styles.nextCard, nextChore.status === 'redo' && styles.nextCardRedo]}>
          <View style={styles.nextRow}>
            <View style={styles.nextIcon}>
              <Ionicons name={choreIcon(nextChore.title)} size={28} color={colors.white} />
            </View>
            <View style={styles.nextCopy}>
              <Text style={styles.nextEyebrow}>{nextChore.status === 'redo' ? 'TRY THIS ONE AGAIN' : 'NEXT UP'}</Text>
              <Text style={styles.nextTitle}>{nextChore.title}</Text>
              <Text style={styles.nextMeta}>{friendlyDue(nextChore)}</Text>
            </View>
            <View style={styles.nextPoints}>
              <Text style={styles.nextPointsText}>+{nextChore.points}</Text>
            </View>
          </View>
          {nextChore.feedback ? <Text style={styles.redoFeedback}>{nextChore.feedback}</Text> : null}
          <TouchableOpacity accessibilityRole="button" style={styles.startButton} onPress={() => onPressChore(nextChore)}>
            <Text style={[styles.startButtonText, nextChore.status === 'redo' && styles.startButtonTextRedo]}>
              {nextChore.status === 'in_progress' ? 'Keep going' : nextChore.status === 'redo' ? 'Try again' : 'Start chore'}
            </Text>
          </TouchableOpacity>
        </View>
      ) : (
        <View style={styles.completeCard}>
          <View style={styles.completeIcon}>
            <Ionicons name="trophy" size={30} color={colors.white} />
          </View>
          <Text style={styles.completeTitle}>Required chores complete!</Text>
          <Text style={styles.completeText}>{bounties.length ? 'Optional bounties are now unlocked.' : 'You are done for today.'}</Text>
        </View>
      )}

      {remainingDailyCards.length ? (
        <View style={styles.listSection}>{remainingDailyCards.map(renderChoreCard)}</View>
      ) : null}

      {additionalRequired.length ? (
        <View style={styles.listSection}>
          <Text style={styles.subSectionTitle}>More required chores</Text>
          <Text style={styles.sectionHelper}>Finish these before optional bounties unlock.</Text>
          {additionalRequired.map(renderChoreCard)}
        </View>
      ) : null}

      {/* Chores come first; routines and events sit below them. */}
      <TodayPlannerCard
        profile={profile}
        routines={routines}
        completions={routineCompletions}
        calendarEvents={calendarEvents}
        onOpenPlanner={onOpenPlanner}
      />

      {onOpenExtraChore || extrasToday.length ? (
        <View style={styles.extraSection}>
          {onOpenExtraChore ? (
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel="I did a chore that wasn't assigned"
              style={styles.extraButton}
              onPress={onOpenExtraChore}
            >
              <View style={styles.extraButtonIcon}>
                <Ionicons name="add" size={24} color={colors.white} />
              </View>
              <View style={styles.extraButtonCopy}>
                <Text style={styles.extraButtonTitle}>I did a chore</Text>
                <Text style={styles.extraButtonText}>Helped out without being asked? Get credit!</Text>
              </View>
              <Ionicons name="chevron-forward" size={20} color={colors.primaryDark} />
            </TouchableOpacity>
          ) : null}
          {extrasToday.map((chore) => {
            const status = extraStatus(chore);
            return (
              <View key={chore.id} style={styles.extraRow}>
                <Ionicons name={choreIcon(chore.title)} size={20} color={colors.primaryDark} />
                <Text style={styles.extraRowTitle} numberOfLines={1}>{chore.title}</Text>
                <View style={[styles.extraPill, { backgroundColor: status.bg }]}>
                  <Ionicons name={status.icon} size={14} color={status.color} />
                  <Text style={[styles.extraPillText, { color: status.color }]}>{status.label}</Text>
                </View>
              </View>
            );
          })}
        </View>
      ) : null}

      <View style={[styles.bountySection, !requiredComplete && styles.lockedSection]}>
        <TouchableOpacity
          accessibilityRole="button"
          style={styles.bountyHeader}
          disabled={!requiredComplete}
          onPress={() => setBountiesOpen((current) => !current)}
        >
          <View style={styles.bountyIcon}>
            <Ionicons name={requiredComplete ? 'trophy' : 'lock-closed'} size={18} color={colors.white} />
          </View>
          <View style={styles.bountyCopy}>
            <Text style={styles.bountyTitle}>
              {bounties.length} bonus {bounties.length === 1 ? 'bounty' : 'bounties'}
            </Text>
            <Text style={styles.bountyText}>
              {requiredComplete ? 'Extra points up for grabs' : 'Unlock when your required chores are done'}
            </Text>
          </View>
          {requiredComplete ? (
            <Text style={styles.bountyLink}>{bountiesOpen ? 'Hide' : 'Show'}</Text>
          ) : bountyPoints ? (
            <Text style={styles.bountyPoints}>+{bountyPoints}</Text>
          ) : null}
        </TouchableOpacity>
        {requiredComplete && bountiesOpen ? (
          <View style={styles.bountyList}>
            {bounties.length ? bounties.map(renderChoreCard) : <Text style={styles.emptyText}>No bounties right now.</Text>}
          </View>
        ) : null}
      </View>
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.ground },
  content: { paddingHorizontal: 20, paddingTop: 24, paddingBottom: 32 },
  header: { flexDirection: 'row', alignItems: 'center', marginBottom: 16 },
  headerCopy: { flex: 1, marginHorizontal: 12 },
  dateLabel: { ...text.meta, fontSize: 14 },
  greeting: { ...text.screenTitle, fontSize: 26, lineHeight: 30 },
  pointsPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colors.pointsSoft,
    borderRadius: radii.pill,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  pointsPillText: { fontFamily: fonts.displayBold, fontSize: 20, color: colors.pointsInk },

  motivationRow: { flexDirection: 'row', gap: 12, marginBottom: 16 },
  motivationCard: { flex: 1, backgroundColor: colors.surface, borderRadius: radii.lg, padding: 14, ...cardShadow },
  eyebrow: text.eyebrow,
  goalRow: { flexDirection: 'row', alignItems: 'center', marginTop: 8 },
  ring: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: colors.pointsSoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  ringLabel: { fontFamily: fonts.displayBold, fontSize: 15, color: colors.pointsInk },
  goalTrack: { height: 8, borderRadius: 4, backgroundColor: colors.pointsSofter, overflow: 'hidden', marginTop: 10 },
  goalFill: { height: '100%', borderRadius: 4, backgroundColor: colors.points },
  rewardTitle: { flex: 1, fontFamily: fonts.display, fontSize: 16, lineHeight: 19, color: colors.ink },
  streakRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 8 },
  streakValue: { fontFamily: fonts.displayBold, fontSize: 24, color: colors.ink },
  streakSegments: { flexDirection: 'row', gap: 5, marginTop: 10 },
  streakSegment: { flex: 1, height: 8, borderRadius: 4, backgroundColor: colors.streakSoft },
  streakSegmentFilled: { backgroundColor: colors.streak },
  motivationHelper: { ...text.meta, marginTop: 8 },

  sectionHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginTop: 20 },
  sectionTitle: text.sectionTitle,
  sectionCount: text.meta,
  doneCount: { fontFamily: fonts.bodyHeavy, fontSize: 14, color: colors.done },
  subSectionTitle: { fontFamily: fonts.display, fontSize: 17, color: colors.ink, marginBottom: 4 },
  sectionHelper: { ...text.meta, marginBottom: 10 },
  progressTrack: { height: 8, borderRadius: 4, backgroundColor: colors.track, overflow: 'hidden', marginTop: 8, marginBottom: 12 },
  progressFill: { height: '100%', borderRadius: 4, backgroundColor: colors.done },

  nextCard: { backgroundColor: colors.primary, borderRadius: radii.xl, padding: 18 },
  nextCardRedo: { backgroundColor: colors.redo },
  nextRow: { flexDirection: 'row', alignItems: 'center' },
  nextIcon: {
    width: 56,
    height: 56,
    borderRadius: 18,
    backgroundColor: 'rgba(255,255,255,0.18)',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 14,
  },
  nextCopy: { flex: 1 },
  nextEyebrow: { fontFamily: fonts.bodyHeavy, fontSize: 12, letterSpacing: 0.8, color: 'rgba(255,255,255,0.88)' },
  nextTitle: { fontFamily: fonts.display, fontSize: 24, lineHeight: 28, color: colors.white },
  nextMeta: { fontFamily: fonts.bodyBold, fontSize: 14, color: 'rgba(255,255,255,0.92)' },
  nextPoints: { backgroundColor: colors.pointsSoft, borderRadius: radii.pill, paddingHorizontal: 10, paddingVertical: 6, marginLeft: 8 },
  nextPointsText: { fontFamily: fonts.displayBold, fontSize: 16, color: colors.pointsInk },
  redoFeedback: {
    fontFamily: fonts.bodyBold,
    color: colors.redo,
    backgroundColor: colors.redoSoft,
    padding: 10,
    borderRadius: 12,
    marginTop: 12,
    overflow: 'hidden',
  },
  startButton: {
    backgroundColor: colors.white,
    borderRadius: 16,
    height: 52,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 14,
  },
  startButtonText: { color: colors.primaryDark, fontSize: 18, fontFamily: fonts.displayBold },
  startButtonTextRedo: { color: colors.redo },

  completeCard: { alignItems: 'center', paddingVertical: 22, backgroundColor: colors.doneSoft, borderRadius: radii.xl },
  completeIcon: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: colors.done,
    alignItems: 'center',
    justifyContent: 'center',
  },
  completeTitle: { fontFamily: fonts.display, fontSize: 20, color: colors.ink, marginTop: 10 },
  completeText: { ...text.meta, marginTop: 4, textAlign: 'center' },

  listSection: { marginTop: 12 },

  extraSection: { backgroundColor: colors.surface, borderRadius: radii.md, padding: 12, marginTop: 16, ...cardShadow },
  extraButton: { flexDirection: 'row', alignItems: 'center', minHeight: 52 },
  extraButtonIcon: {
    width: 40,
    height: 40,
    borderRadius: 14,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  extraButtonCopy: { flex: 1 },
  extraButtonTitle: { fontFamily: fonts.display, fontSize: 18, color: colors.ink },
  extraButtonText: { ...text.meta },
  extraRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderTopWidth: 1,
    borderTopColor: colors.line,
    paddingTop: 10,
    marginTop: 10,
  },
  extraRowTitle: { flex: 1, fontFamily: fonts.bodyBold, fontSize: 15, color: colors.ink },
  extraPill: { flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: radii.pill, paddingHorizontal: 10, paddingVertical: 4 },
  extraPillText: { fontFamily: fonts.bodyHeavy, fontSize: 12 },

  bountySection: { backgroundColor: colors.bountySoft, borderRadius: radii.md, padding: 12, marginTop: 12 },
  lockedSection: { opacity: 0.92 },
  bountyHeader: { flexDirection: 'row', alignItems: 'center', minHeight: 44 },
  bountyIcon: {
    width: 36,
    height: 36,
    borderRadius: 12,
    backgroundColor: colors.bounty,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  bountyCopy: { flex: 1 },
  bountyTitle: { fontFamily: fonts.bodyHeavy, fontSize: 15, color: colors.bountyInk },
  bountyText: { fontFamily: fonts.bodyBold, fontSize: 13, color: colors.bountyMuted },
  bountyLink: { fontFamily: fonts.bodyHeavy, fontSize: 14, color: colors.bountyInk },
  bountyPoints: { fontFamily: fonts.displayBold, fontSize: 15, color: colors.bountyInk },
  bountyList: { marginTop: 10 },
  emptyText: { ...text.meta, fontStyle: 'italic', marginBottom: 12 },
});
