import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Reward, Profile } from '../types';
import { cardShadow, colors, fonts, radii } from '../theme';

interface RewardCardProps {
  reward: Reward;
  profile: Profile;
  currentMember?: Profile;
  onClaim?: (reward: Reward) => void;
  onDelete?: (reward: Reward) => void;
  onPin?: (reward: Reward) => void;
  isPinned?: boolean;
}

export const RewardCard: React.FC<RewardCardProps> = ({ 
  reward, 
  profile, 
  currentMember, 
  onClaim, 
  onDelete,
  onPin,
  isPinned = false,
}) => {
  const myPoints = currentMember?.points || 0;
  const canAfford = myPoints >= reward.points;
  const progress = reward.points > 0 ? Math.min(1, myPoints / reward.points) : 1;

  return (
    <View style={[styles.card, isPinned && styles.cardPinned]}>
      <View style={styles.row}>
        <View style={styles.giftIcon} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Ionicons name="gift" size={22} color={colors.bounty} />
        </View>
        <Text style={styles.title}>{reward.title}</Text>
        <View style={styles.costPill}>
          <Ionicons name="star" size={13} color={colors.points} />
          <Text style={styles.costText}>{reward.points}</Text>
        </View>
        {profile.role !== 'child' ? (
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel={`Delete ${reward.title}`}
            style={styles.deleteBtn}
            onPress={() => onDelete?.(reward)}
          >
            <Ionicons name="trash-outline" size={18} color={colors.redo} />
          </TouchableOpacity>
        ) : null}
      </View>
      {profile.role === 'child' ? (
        <View
          style={styles.progressWrap}
          accessible
          accessibilityLabel={canAfford ? 'You have enough points' : `${reward.points - myPoints} more points needed`}
        >
          <View style={styles.progressTrack}>
            <View style={[styles.progressFill, { width: `${Math.round(progress * 100)}%` }, canAfford && styles.progressFillDone]} />
          </View>
          <Text style={[styles.progressText, canAfford && styles.progressTextDone]}>
            {canAfford ? 'You can get this!' : `${reward.points - myPoints} more to go`}
          </Text>
        </View>
      ) : null}
      {profile.role === 'child' ? (
        <View style={[styles.row, styles.actions]}>
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityState={{ selected: isPinned }}
            style={[styles.pinBtn, isPinned && styles.pinBtnActive]}
            onPress={() => onPin?.(reward)}
          >
            <Ionicons name={isPinned ? 'flag' : 'flag-outline'} size={16} color={isPinned ? colors.white : colors.pointsInk} />
            <Text style={[styles.pinBtnText, isPinned && styles.pinBtnTextActive]}>{isPinned ? 'Pinned Goal' : 'Pin Goal'}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityState={{ disabled: !canAfford }}
            style={[styles.claimBtn, !canAfford && styles.claimBtnDisabled]}
            disabled={!canAfford}
            onPress={() => onClaim?.(reward)}
          >
            <Text style={[styles.claimBtnText, !canAfford && styles.claimBtnTextDisabled]}>Claim Reward</Text>
          </TouchableOpacity>
        </View>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  card: { backgroundColor: colors.surface, borderRadius: radii.lg, padding: 14, borderWidth: 2, borderColor: colors.surface, ...cardShadow },
  cardPinned: { borderColor: colors.points },
  row: { flexDirection: 'row', alignItems: 'center' },
  giftIcon: {
    width: 42,
    height: 42,
    borderRadius: 14,
    backgroundColor: colors.bountySoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  title: { flex: 1, fontFamily: fonts.bodyHeavy, fontSize: 17, color: colors.ink },
  costPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.pointsSoft,
    borderRadius: radii.pill,
    paddingHorizontal: 10,
    paddingVertical: 4,
    marginLeft: 8,
  },
  costText: { fontFamily: fonts.displayBold, fontSize: 16, color: colors.pointsInk },
  progressWrap: { marginTop: 12 },
  progressTrack: { height: 10, borderRadius: 5, backgroundColor: colors.track, overflow: 'hidden' },
  progressFill: { height: '100%', borderRadius: 5, backgroundColor: colors.points },
  progressFillDone: { backgroundColor: colors.done },
  progressText: { fontFamily: fonts.bodyHeavy, fontSize: 12, color: colors.inkMuted, marginTop: 4 },
  progressTextDone: { color: colors.done },
  actions: { marginTop: 12, gap: 8 },
  pinBtn: {
    flex: 1,
    flexDirection: 'row',
    gap: 6,
    backgroundColor: colors.pointsSofter,
    borderRadius: 14,
    minHeight: 46,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: colors.pointsBorder,
  },
  pinBtnActive: { backgroundColor: colors.pointsInk, borderColor: colors.pointsInk },
  pinBtnText: { fontFamily: fonts.bodyHeavy, fontSize: 15, color: colors.pointsInk },
  pinBtnTextActive: { color: colors.white },
  claimBtn: { flex: 1.3, backgroundColor: colors.primary, borderRadius: 14, minHeight: 46, alignItems: 'center', justifyContent: 'center' },
  claimBtnDisabled: { backgroundColor: colors.track },
  claimBtnText: { fontFamily: fonts.displayBold, fontSize: 16, color: colors.white },
  claimBtnTextDisabled: { color: colors.inkMuted },
  deleteBtn: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 14,
    backgroundColor: colors.redoSoft,
    marginLeft: 8,
  },
});
