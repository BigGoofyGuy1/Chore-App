import React, { useEffect, useState } from 'react';
import { Alert, Modal, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { db } from '../firebase';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDocs,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  updateDoc,
  where
} from '@react-native-firebase/firestore';
import { PointsLog, Profile, Redemption, Reward } from '../types';
import { Ionicons } from '@expo/vector-icons';
import { RewardCard } from '../components/RewardCard';
import { Avatar } from '../components/Avatar';
import { cardShadow, colors, field, fonts, placeholderColor, radii, text } from '../theme';
import { snapshotExists } from '../utils/firestoreSnapshot';
import { getMissingSuggestedRewards, groupRewardsByTier } from '../utils/rewardTiers';

interface StoreScreenProps {
  profile: Profile;
  rewards: Reward[];
  familyMembers: Profile[];
}

type AdjustDirection = 'add' | 'remove';

type CollapsibleCardProps = {
  title: string;
  subtitle?: string;
  icon: React.ComponentProps<typeof Ionicons>['name'];
  tint?: { soft: string; ink: string };
  badge?: number;
  children: React.ReactNode;
  defaultOpen?: boolean;
};

const CollapsibleCard: React.FC<CollapsibleCardProps> = ({
  title,
  subtitle,
  icon,
  tint = { soft: colors.primarySoft, ink: colors.primaryDark },
  badge,
  children,
  defaultOpen = false,
}) => {
  const [open, setOpen] = useState(defaultOpen);

  return (
    <View style={styles.card}>
      <TouchableOpacity
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={`${title}${badge ? `, ${badge} waiting` : ''}`}
        accessibilityHint={open ? 'Hides this section' : 'Shows this section'}
        style={styles.cardHeader}
        onPress={() => setOpen(prev => !prev)}
      >
        <View style={[styles.cardIcon, { backgroundColor: tint.soft }]}>
          <Ionicons name={icon} size={20} color={tint.ink} />
        </View>
        <View style={styles.cardHeaderCopy}>
          <Text style={styles.cardTitle}>{title}</Text>
          {!!subtitle && <Text style={styles.cardSubtitle}>{subtitle}</Text>}
        </View>
        {badge ? (
          <View style={styles.cardBadge}>
            <Text style={styles.cardBadgeText}>{badge}</Text>
          </View>
        ) : null}
        <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={22} color={colors.inkMuted} />
      </TouchableOpacity>
      {open && <View style={styles.cardBody}>{children}</View>}
    </View>
  );
};

const formatTimestamp = (ts?: any) => {
  if (!ts) return '';
  const date = ts?.toDate ? ts.toDate() : ts instanceof Date ? ts : new Date(ts);
  return date.toLocaleString();
};

export const StoreScreen: React.FC<StoreScreenProps> = ({ profile, rewards, familyMembers }) => {
  const insets = useSafeAreaInsets();
  const [rTitle, setRTitle] = useState('');
  const [rPoints, setRPoints] = useState('20');
  const [adjMemberId, setAdjMemberId] = useState<string | null>(null);
  const [adjPoints, setAdjPoints] = useState('0');
  const [adjNote, setAdjNote] = useState('');
  const [adjusting, setAdjusting] = useState(false);
  const [selectedMemberId, setSelectedMemberId] = useState<string | null>(null);
  const [memberLogs, setMemberLogs] = useState<PointsLog[]>([]);
  const [logsLoading, setLogsLoading] = useState(false);
  const [logsModalVisible, setLogsModalVisible] = useState(false);
  const [redemptions, setRedemptions] = useState<Redemption[]>([]);
  const [redemptionActionId, setRedemptionActionId] = useState<string | null>(null);
  const [addingSuggested, setAddingSuggested] = useState(false);

  const currentMember = familyMembers.find(m => m.uid === profile.uid);
  const selectedMember = familyMembers.find(m => m.uid === selectedMemberId) || null;
  const adjustMember = familyMembers.find(m => m.uid === adjMemberId) || null;

  useEffect(() => {
    if (!profile?.familyCode || !selectedMemberId) {
      setMemberLogs([]);
      return;
    }

    setLogsLoading(true);
    const logsQuery = query(
      collection(db, 'pointsLogs'),
      where('familyCode', '==', profile.familyCode),
      where('memberUid', '==', selectedMemberId),
      orderBy('createdAt', 'desc')
    );

    const unsubscribe = onSnapshot(
      logsQuery,
      snap => {
        setMemberLogs(snap.docs.map(d => ({ id: d.id, ...d.data() } as PointsLog)));
        setLogsLoading(false);
      },
      err => {
        console.error('Points Logs Listener Error:', err);
        setLogsLoading(false);
      }
    );

    return () => unsubscribe();
  }, [profile?.familyCode, selectedMemberId]);

  useEffect(() => {
    if (!profile?.familyCode) {
      setRedemptions([]);
      return;
    }

    const redemptionsQuery = query(
      collection(db, 'redemptions'),
      where('familyCode', '==', profile.familyCode),
      orderBy('createdAt', 'desc')
    );

    const unsubscribe = onSnapshot(
      redemptionsQuery,
      snap => {
        setRedemptions(snap.docs.map(d => ({ id: d.id, ...d.data() } as Redemption)));
      },
      err => console.error('Redemptions Listener Error:', err)
    );

    return () => unsubscribe();
  }, [profile?.familyCode]);

  useEffect(() => {
    if (profile.role === 'parent' && !adjMemberId && familyMembers.length > 0) {
      setAdjMemberId(familyMembers[0].uid);
    }
  }, [profile.role, familyMembers, adjMemberId]);

  const addReward = async () => {
    const title = rTitle.trim();
    const points = Number(rPoints.trim());
    if (!title || !Number.isInteger(points) || points <= 0) {
      Alert.alert('Invalid Reward', 'Enter a title and a positive whole-number point cost.');
      return;
    }
    try {
      await addDoc(collection(db, 'rewards'), {
        title,
        points,
        familyCode: profile.familyCode
      });
      setRTitle('');
      setRPoints('20');
    } catch (e) {
      console.error(e);
      Alert.alert('Error', 'Failed to add reward.');
    }
  };

  const missingSuggested = getMissingSuggestedRewards(rewards);
  const rewardGroups = groupRewardsByTier(rewards);

  const addSuggestedRewards = async () => {
    if (addingSuggested || missingSuggested.length === 0) return;
    setAddingSuggested(true);
    let added = 0;
    let toAdd = missingSuggested;
    try {
      // Re-read the family's rewards so a store that hasn't finished loading can't add duplicates.
      const existingSnap = await getDocs(
        query(collection(db, 'rewards'), where('familyCode', '==', profile.familyCode))
      );
      toAdd = getMissingSuggestedRewards(
        existingSnap.docs.map(d => ({ id: d.id, ...d.data() } as Reward))
      );
      for (const reward of toAdd) {
        await addDoc(collection(db, 'rewards'), {
          title: reward.title,
          points: reward.points,
          familyCode: profile.familyCode,
        });
        added += 1;
      }
    } catch (e) {
      console.error(e);
      Alert.alert('Error', `Added ${added} of ${toAdd.length} rewards. Tap again to add the rest.`);
    } finally {
      setAddingSuggested(false);
    }
  };

  const togglePinnedReward = async (reward: Reward) => {
    if (!currentMember) {
      Alert.alert('Profile Not Ready', 'Your family profile is still loading.');
      return;
    }
    try {
      await updateDoc(doc(collection(db, 'members'), currentMember.uid), {
        pinnedRewardId: currentMember.pinnedRewardId === reward.id ? null : reward.id,
      });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Unable to update your reward goal.';
      Alert.alert('Goal Update Failed', message);
    }
  };

  const applyAdjustment = async (direction: AdjustDirection) => {
    if (profile.role !== 'parent') return;
    if (!adjustMember) {
      Alert.alert('Select Member', 'Choose a family member first.');
      return;
    }
    if (!adjNote.trim()) {
      Alert.alert('Notes Required', 'Please enter a note for this adjustment.');
      return;
    }

    const rawPoints = Math.abs(parseInt(adjPoints) || 0);
    if (!rawPoints) {
      Alert.alert('Points Required', 'Enter a points value.');
      return;
    }

    setAdjusting(true);
    try {
      await runTransaction(db, async transaction => {
        const memberRef = doc(collection(db, 'members'), adjustMember.uid);
        const logRef = doc(collection(db, 'pointsLogs'));

        const memberSnap = await transaction.get(memberRef);
        if (!snapshotExists(memberSnap)) throw 'Member does not exist!';

        const currentPoints = ((memberSnap.data() as Profile).points || 0);
        const requestedDelta = direction === 'add' ? rawPoints : -rawPoints;
        const nextPoints = Math.max(0, currentPoints + requestedDelta);
        const appliedDelta = nextPoints - currentPoints;

        if (appliedDelta === 0) throw 'No points to adjust.';

        transaction.update(memberRef, { points: nextPoints });
        transaction.set(logRef, {
          familyCode: adjustMember.familyCode,
          memberUid: adjustMember.uid,
          memberName: adjustMember.displayName,
          pointsDelta: appliedDelta,
          note: adjNote.trim(),
          createdAt: serverTimestamp(),
          createdByUid: profile.uid,
          createdByName: profile.displayName,
          source: 'manual_adjustment'
        });
      });

      setAdjPoints('0');
      setAdjNote('');
    } catch (e) {
      console.error(e);
      Alert.alert('Error', 'Failed to update points.');
    } finally {
      setAdjusting(false);
    }
  };

  const requestRedemption = async (reward: Reward) => {
    if (!profile?.familyCode) {
      Alert.alert('Error', 'Family code is missing.');
      return;
    }

    Alert.alert(
      'Request Reward',
      `Request "${reward.title}" for ${reward.points} points?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Request',
          onPress: async () => {
            try {
              await runTransaction(db, async transaction => {
                const memberRef = doc(collection(db, 'members'), profile.uid);
                const rewardRef = doc(collection(db, 'rewards'), reward.id);
                const memberSnap = await transaction.get(memberRef);
                const rewardSnap = await transaction.get(rewardRef);
                if (!snapshotExists(memberSnap)) throw new Error('Member does not exist.');
                if (!snapshotExists(rewardSnap)) throw new Error('Reward is no longer available.');

                const latestReward = { id: rewardSnap.id, ...rewardSnap.data() } as Reward;
                if (latestReward.familyCode !== profile.familyCode) {
                  throw new Error('Reward belongs to another family.');
                }

                const currentPoints = ((memberSnap.data() as Profile).points || 0);
                const cost = latestReward.points;
                if (!Number.isInteger(cost) || cost <= 0) {
                  throw new Error('Reward has an invalid point cost.');
                }
                if (currentPoints < cost) {
                  throw new Error('Not enough points to request this reward.');
                }

                const redemptionRef = doc(collection(db, 'redemptions'));
                transaction.set(redemptionRef, {
                  rewardId: latestReward.id,
                  rewardTitle: latestReward.title,
                  points: cost,
                  requesterUid: profile.uid,
                  requesterName: profile.displayName,
                  familyCode: profile.familyCode,
                  status: 'pending',
                  createdAt: serverTimestamp()
                });
              });

              Alert.alert('Requested', 'Your reward request was sent for approval.');
            } catch (e: any) {
              console.error(e);
              Alert.alert('Error', e?.message || 'Failed to request reward.');
            }
          }
        }
      ]
    );
  };

  const approveRedemption = async (redemption: Redemption) => {
    if (profile.role !== 'parent') return;
    if (redemption.status !== 'pending') return;

    setRedemptionActionId(redemption.id);
    try {
      await runTransaction(db, async transaction => {
        const redemptionRef = doc(collection(db, 'redemptions'), redemption.id);
        const redemptionSnap = await transaction.get(redemptionRef);
        if (!snapshotExists(redemptionSnap)) throw new Error('Request not found.');

        const latest = redemptionSnap.data() as Redemption;
        if (latest.status !== 'pending') throw new Error('Request already decided.');

        const memberRef = doc(collection(db, 'members'), latest.requesterUid);
        const memberSnap = await transaction.get(memberRef);
        if (!snapshotExists(memberSnap)) throw new Error('Member not found.');

        const currentPoints = ((memberSnap.data() as Profile).points || 0);
        const cost = Math.abs(latest.points || 0);
        if (currentPoints < cost) throw new Error('Insufficient points to approve.');

        transaction.update(memberRef, { points: currentPoints - cost });
        transaction.update(redemptionRef, {
          status: 'approved',
          decidedAt: serverTimestamp(),
          decidedByUid: profile.uid,
          decidedByName: profile.displayName
        });

        const logRef = doc(collection(db, 'pointsLogs'));
        transaction.set(logRef, {
          familyCode: latest.familyCode,
          memberUid: latest.requesterUid,
          memberName: latest.requesterName,
          pointsDelta: -cost,
          note: `Reward redeemed: ${latest.rewardTitle}`,
          createdAt: serverTimestamp(),
          createdByUid: profile.uid,
          createdByName: profile.displayName,
          source: 'redemption'
        });
      });
    } catch (e: any) {
      console.error(e);
      Alert.alert('Error', e?.message || 'Failed to approve request.');
    } finally {
      setRedemptionActionId(null);
    }
  };

  const denyRedemption = async (redemption: Redemption) => {
    if (profile.role !== 'parent') return;
    if (redemption.status !== 'pending') return;

    Alert.alert('Deny Request', `Deny "${redemption.rewardTitle}"?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Deny',
        style: 'destructive',
        onPress: async () => {
          setRedemptionActionId(redemption.id);
          try {
            await runTransaction(db, async transaction => {
              const redemptionRef = doc(collection(db, 'redemptions'), redemption.id);
              const redemptionSnap = await transaction.get(redemptionRef);
              if (!snapshotExists(redemptionSnap)) throw new Error('Request not found.');
              const latest = redemptionSnap.data() as Redemption;
              if (latest.status !== 'pending') throw new Error('Request already decided.');

              transaction.update(redemptionRef, {
                status: 'denied',
                decidedAt: serverTimestamp(),
                decidedByUid: profile.uid,
                decidedByName: profile.displayName
              });
            });
          } catch (e: any) {
            console.error(e);
            Alert.alert('Error', e?.message || 'Failed to deny request.');
          } finally {
            setRedemptionActionId(null);
          }
        }
      }
    ]);
  };

  const handleDelete = async (reward: Reward) => {
    Alert.alert('Delete Reward', 'Are you sure?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            await deleteDoc(doc(collection(db, 'rewards'), reward.id));
          } catch (e) {
            console.error(e);
            Alert.alert('Error', 'Failed to delete reward.');
          }
        }
      }
    ]);
  };

  const sortedMembers = [...familyMembers].sort((a, b) => {
    if (a.role !== b.role) return a.role === 'parent' ? -1 : 1;
    return a.displayName.localeCompare(b.displayName);
  });

  const myRedemptions = redemptions.filter(r => r.requesterUid === profile.uid);
  const pendingRedemptions = redemptions.filter(r => r.status === 'pending');

  const getRedemptionStatusStyle = (status: Redemption['status']) => {
    switch (status) {
      case 'approved':
        return { label: 'Approved', color: colors.done, soft: colors.doneSoft };
      case 'denied':
        return { label: 'Denied', color: colors.redo, soft: colors.redoSoft };
      case 'pending':
      default:
        return { label: 'Pending', color: colors.pointsInk, soft: colors.pointsSoft };
    }
  };

  const pointsTint = { soft: colors.pointsSoft, ink: colors.pointsInk };
  const doneTint = { soft: colors.doneSoft, ink: colors.done };
  const bountyTint = { soft: colors.bountySoft, ink: colors.bountyInk };

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Text style={styles.eyebrow}>STORE</Text>
      <Text style={styles.title}>Rewards & points</Text>

      {profile.role === 'child' && (
        <View style={styles.walletCard} accessible accessibilityLabel={`Your wallet: ${currentMember?.points || 0} points`}>
          <View style={styles.walletIcon}>
            <Ionicons name="star" size={30} color={colors.white} />
          </View>
          <View style={styles.walletCopy}>
            <Text style={styles.walletLabel}>Your Wallet</Text>
            <Text style={styles.walletPoints}>{currentMember?.points || 0}</Text>
            <Text style={styles.walletSub}>Total Points</Text>
          </View>
        </View>
      )}

      {profile.role === 'parent' && (
        <CollapsibleCard
          title="Redemption Requests"
          subtitle="Approve or deny reward requests"
          icon="mail-unread"
          tint={doneTint}
          badge={pendingRedemptions.length}
          defaultOpen={pendingRedemptions.length > 0}
        >
          {pendingRedemptions.length === 0 && (
            <Text style={styles.emptyText}>No pending requests.</Text>
          )}
          {pendingRedemptions.map(req => {
            const status = getRedemptionStatusStyle(req.status);
            const isBusy = redemptionActionId === req.id;
            return (
              <View key={req.id} style={styles.redemptionRow}>
                <View style={styles.redemptionHeader}>
                  <Avatar uid={req.requesterUid} name={req.requesterName} size={36} />
                  <View style={styles.redemptionCopy}>
                    <Text style={styles.redemptionTitle}>{req.rewardTitle}</Text>
                    <Text style={styles.redemptionMeta}>
                      {req.requesterName} · {formatTimestamp(req.createdAt)}
                    </Text>
                  </View>
                  <View style={[styles.statusPill, { backgroundColor: status.soft }]}>
                    <Text style={[styles.statusPillText, { color: status.color }]}>{status.label}</Text>
                  </View>
                </View>
                <View style={styles.redemptionActions}>
                  <TouchableOpacity
                    accessibilityRole="button"
                    style={[styles.denyBtn, isBusy && styles.actionBtnDisabled]}
                    onPress={() => denyRedemption(req)}
                    disabled={isBusy}
                  >
                    <Text style={styles.denyBtnText}>Deny</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    accessibilityRole="button"
                    style={[styles.approveBtn, isBusy && styles.actionBtnDisabled]}
                    onPress={() => approveRedemption(req)}
                    disabled={isBusy}
                  >
                    <Text style={styles.approveBtnText}>Approve −{req.points} pts</Text>
                  </TouchableOpacity>
                </View>
              </View>
            );
          })}
        </CollapsibleCard>
      )}

      {profile.role === 'parent' && (
        <CollapsibleCard
          title="Quick Adjust Points"
          subtitle="Add or remove points with notes"
          icon="swap-vertical"
          tint={pointsTint}
        >
          <Text style={styles.inputLabel}>Select Member</Text>
          <View style={styles.memberPicker}>
            {sortedMembers.map(member => {
              const active = member.uid === adjMemberId;
              return (
                <TouchableOpacity
                  key={member.uid}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  style={[styles.memberChip, active && styles.memberChipActive]}
                  onPress={() => setAdjMemberId(member.uid)}
                >
                  <Avatar uid={member.uid} name={member.displayName} size={30} />
                  <View>
                    <Text style={[styles.memberChipText, active && styles.memberChipTextActive]}>{member.displayName}</Text>
                    <Text style={[styles.memberChipSub, active && styles.memberChipTextActive]}>{member.points || 0} pts</Text>
                  </View>
                </TouchableOpacity>
              );
            })}
          </View>

          <Text style={styles.inputLabel}>Points</Text>
          <TextInput
            style={styles.input}
            placeholder="10"
            placeholderTextColor={placeholderColor}
            value={adjPoints}
            onChangeText={setAdjPoints}
            keyboardType="numeric"
            accessibilityLabel="Points"
          />

          <Text style={styles.inputLabel}>Notes</Text>
          <TextInput
            style={[styles.input, styles.inputNote]}
            placeholder="Why are you adjusting points?"
            placeholderTextColor={placeholderColor}
            value={adjNote}
            onChangeText={setAdjNote}
            multiline
            numberOfLines={3}
            accessibilityLabel="Notes"
          />

          <View style={styles.actionRow}>
            <TouchableOpacity
              accessibilityRole="button"
              style={[styles.denyBtn, adjusting && styles.actionBtnDisabled]}
              onPress={() => applyAdjustment('remove')}
              disabled={adjusting}
            >
              <Text style={styles.denyBtnText}>Remove Points</Text>
            </TouchableOpacity>
            <TouchableOpacity
              accessibilityRole="button"
              style={[styles.approveBtn, adjusting && styles.actionBtnDisabled]}
              onPress={() => applyAdjustment('add')}
              disabled={adjusting}
            >
              <Text style={styles.approveBtnText}>Add Points</Text>
            </TouchableOpacity>
          </View>
        </CollapsibleCard>
      )}

      {profile.role === 'parent' && (
        <CollapsibleCard title="Manage Rewards" subtitle="Create new rewards" icon="add-circle">
          <Text style={styles.inputLabel}>Reward</Text>
          <TextInput
            style={styles.input}
            placeholder="Reward Name"
            placeholderTextColor={placeholderColor}
            value={rTitle}
            onChangeText={setRTitle}
            accessibilityLabel="Reward name"
          />
          <Text style={styles.inputLabel}>Cost</Text>
          <TextInput
            style={styles.input}
            placeholder="Points Cost"
            placeholderTextColor={placeholderColor}
            value={rPoints}
            onChangeText={setRPoints}
            keyboardType="numeric"
            accessibilityLabel="Points cost"
          />
          <TouchableOpacity accessibilityRole="button" style={styles.primaryBtn} onPress={addReward}>
            <Text style={styles.primaryBtnText}>Add New Reward</Text>
          </TouchableOpacity>
          {missingSuggested.length > 0 ? (
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityState={{ disabled: addingSuggested }}
              style={[styles.secondaryBtn, addingSuggested && styles.actionBtnDisabled]}
              onPress={addSuggestedRewards}
              disabled={addingSuggested}
            >
              <Ionicons name="sparkles-outline" size={16} color={colors.primary} />
              <Text style={styles.secondaryBtnText}>
                {addingSuggested
                  ? 'Adding rewards...'
                  : `Add ${missingSuggested.length} suggested reward${missingSuggested.length === 1 ? '' : 's'}`}
              </Text>
            </TouchableOpacity>
          ) : null}
        </CollapsibleCard>
      )}

      {profile.role === 'child' && (
        <CollapsibleCard title="My Requests" subtitle="Track your reward requests" icon="time" tint={bountyTint}>
          {myRedemptions.length === 0 && (
            <Text style={styles.emptyText}>No requests yet.</Text>
          )}
          {myRedemptions.map(req => {
            const status = getRedemptionStatusStyle(req.status);
            return (
              <View key={req.id} style={[styles.redemptionRow, styles.redemptionHeader]}>
                <View style={styles.redemptionCopy}>
                  <Text style={styles.redemptionTitle}>{req.rewardTitle}</Text>
                  <Text style={styles.redemptionMeta}>
                    {req.points} pts · {formatTimestamp(req.createdAt)}
                  </Text>
                </View>
                <View style={[styles.statusPill, { backgroundColor: status.soft }]}>
                  <Text style={[styles.statusPillText, { color: status.color }]}>{status.label}</Text>
                </View>
              </View>
            );
          })}
        </CollapsibleCard>
      )}

      <CollapsibleCard title="Family Points" subtitle="Tap a member to view their points log" icon="people" tint={pointsTint}>
        {sortedMembers.length === 0 && <Text style={styles.emptyText}>No family members yet.</Text>}
        {sortedMembers.map(member => {
          return (
            <TouchableOpacity
              key={member.uid}
              accessibilityRole="button"
              accessibilityLabel={`${member.displayName}, ${member.points || 0} points. Open points log`}
              style={styles.memberRow}
              onPress={() => {
                setSelectedMemberId(member.uid);
                setLogsModalVisible(true);
              }}
            >
              <Avatar uid={member.uid} name={member.displayName} size={36} />
              <View style={styles.memberCopy}>
                <Text style={styles.memberName}>{member.displayName}</Text>
                <Text style={styles.memberRole}>{member.role === 'parent' ? 'Parent' : 'Child'}</Text>
              </View>
              <Text style={styles.memberPoints}>{member.points || 0} pts</Text>
              <Ionicons name="chevron-forward" size={18} color={colors.inkFaint} />
            </TouchableOpacity>
          );
        })}
      </CollapsibleCard>

      <Text style={styles.sectionTitle}>Available rewards</Text>
      <Text style={styles.sectionSub}>
        {profile.role === 'child' ? 'Redeem points or pin a goal' : 'What kids can spend their points on'}
      </Text>
      {rewards.length === 0 && <Text style={styles.emptyText}>No rewards added yet.</Text>}
      {rewardGroups.map(group => (
        <View key={group.tier.key} style={styles.tierGroup}>
          <View style={styles.tierHeader}>
            <Text style={styles.tierTitle}>{group.tier.title}</Text>
            <Text style={styles.tierSub}>{group.tier.subtitle}</Text>
          </View>
          <View style={styles.rewardGrid}>
            {group.rewards.map(r => (
              <RewardCard
                key={r.id}
                reward={r}
                profile={profile}
                currentMember={currentMember}
                onClaim={requestRedemption}
                onDelete={handleDelete}
                onPin={togglePinnedReward}
                isPinned={currentMember?.pinnedRewardId === r.id}
              />
            ))}
          </View>
        </View>
      ))}

      <Modal
        visible={logsModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setLogsModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={[styles.modalContent, { paddingBottom: 20 + insets.bottom }]}>
            <View style={styles.modalHeader}>
              {selectedMember ? <Avatar uid={selectedMember.uid} name={selectedMember.displayName} size={36} /> : null}
              <Text style={styles.modalTitle}>
                {selectedMember ? `Points Log: ${selectedMember.displayName}` : "Points Log"}
              </Text>
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel="Close points log"
                style={styles.modalClose}
                onPress={() => setLogsModalVisible(false)}
              >
                <Ionicons name="close" size={24} color={colors.inkMuted} />
              </TouchableOpacity>
            </View>

            <ScrollView>
              {logsLoading && <Text style={styles.mutedText}>Loading...</Text>}
              {!logsLoading && memberLogs.length === 0 && (
                <Text style={styles.emptyText}>No points activity yet.</Text>
              )}
              {!logsLoading && memberLogs.length > 0 && (
                <View>
                  {memberLogs.map(log => {
                    const delta = log.pointsDelta || 0;
                    const deltaLabel = delta > 0 ? `+${delta}` : `${delta}`;
                    return (
                      <View key={log.id} style={styles.logRow}>
                        <View style={[styles.logDeltaPill, delta < 0 && styles.logDeltaPillNegative]}>
                          <Text style={[styles.logDelta, delta < 0 && styles.logDeltaNegative]}>{deltaLabel}</Text>
                        </View>
                        <View style={styles.logCopy}>
                          {!!log.note && <Text style={styles.logNote}>{log.note}</Text>}
                          <Text style={styles.logMeta}>
                            By {log.createdByName || 'Unknown'} · {formatTimestamp(log.createdAt)}
                          </Text>
                        </View>
                      </View>
                    );
                  })}
                </View>
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.ground },
  content: { paddingHorizontal: 20, paddingTop: 24, paddingBottom: 120 },
  eyebrow: text.eyebrow,
  title: { ...text.screenTitle, marginBottom: 4 },
  sectionTitle: { ...text.sectionTitle, marginTop: 24 },
  sectionSub: { ...text.meta, marginBottom: 10 },
  card: { backgroundColor: colors.surface, borderRadius: radii.lg, marginTop: 12, ...cardShadow },
  cardHeader: { flexDirection: 'row', alignItems: 'center', padding: 14, minHeight: 64 },
  cardIcon: { width: 40, height: 40, borderRadius: 14, alignItems: 'center', justifyContent: 'center', marginRight: 12 },
  cardHeaderCopy: { flex: 1 },
  cardTitle: { fontFamily: fonts.display, fontSize: 18, color: colors.ink },
  cardSubtitle: { ...text.meta, fontSize: 12, marginTop: 1 },
  cardBadge: {
    minWidth: 24,
    height: 24,
    borderRadius: 12,
    paddingHorizontal: 6,
    backgroundColor: colors.streakDark,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 8,
  },
  cardBadgeText: { color: colors.white, fontFamily: fonts.bodyHeavy, fontSize: 12 },
  cardBody: { paddingHorizontal: 16, paddingBottom: 16 },
  walletCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.pointsSoft,
    borderRadius: radii.xl,
    padding: 18,
    marginTop: 12,
  },
  walletIcon: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: colors.points,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 16,
  },
  walletCopy: { flex: 1 },
  walletLabel: { fontFamily: fonts.bodyHeavy, fontSize: 14, color: colors.pointsInk },
  walletPoints: { fontFamily: fonts.displayBold, fontSize: 48, lineHeight: 54, color: colors.pointsInk },
  walletSub: { fontFamily: fonts.bodyBold, fontSize: 13, color: colors.pointsInk },
  inputLabel: { ...text.label, marginTop: 10 },
  input: { ...field, marginBottom: 6 },
  inputNote: { height: 90, textAlignVertical: 'top' },
  primaryBtn: { backgroundColor: colors.primary, borderRadius: 16, minHeight: 52, alignItems: 'center', justifyContent: 'center', marginTop: 12 },
  primaryBtnText: { color: colors.white, fontFamily: fonts.displayBold, fontSize: 18 },
  emptyText: { ...text.meta, fontStyle: 'italic', textAlign: 'center', marginTop: 8 },
  mutedText: { ...text.meta, marginTop: 8 },
  actionRow: { flexDirection: 'row', gap: 8, marginTop: 12 },
  approveBtn: { flex: 1.4, backgroundColor: colors.done, borderRadius: 14, minHeight: 46, paddingHorizontal: 8, alignItems: 'center', justifyContent: 'center' },
  approveBtnText: { color: colors.white, fontFamily: fonts.displayBold, fontSize: 16, textAlign: 'center' },
  denyBtn: { flex: 1, borderRadius: 14, minHeight: 46, paddingHorizontal: 8, borderWidth: 2, borderColor: colors.redoBorder, alignItems: 'center', justifyContent: 'center' },
  denyBtnText: { color: colors.redo, fontFamily: fonts.bodyHeavy, fontSize: 15, textAlign: 'center' },
  actionBtnDisabled: { opacity: 0.6 },
  secondaryBtn: { flexDirection: 'row', gap: 8, backgroundColor: colors.primarySoft, borderRadius: 16, minHeight: 48, alignItems: 'center', justifyContent: 'center', marginTop: 10 },
  secondaryBtnText: { color: colors.primaryDark, fontFamily: fonts.bodyBold, fontSize: 16 },
  memberPicker: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 6 },
  memberChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.ground,
    paddingVertical: 5,
    paddingLeft: 5,
    paddingRight: 14,
    borderRadius: radii.pill,
    borderWidth: 2,
    borderColor: colors.line,
  },
  memberChipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  memberChipText: { fontFamily: fonts.bodyHeavy, fontSize: 14, color: colors.ink },
  memberChipSub: { fontFamily: fonts.bodyBold, fontSize: 12, color: colors.inkMuted },
  memberChipTextActive: { color: colors.white },
  memberRow: { flexDirection: 'row', alignItems: 'center', minHeight: 56, paddingVertical: 8, borderTopWidth: 1, borderTopColor: colors.line },
  memberCopy: { flex: 1, marginLeft: 12 },
  memberName: { fontFamily: fonts.bodyHeavy, fontSize: 15, color: colors.ink },
  memberRole: { ...text.meta, fontSize: 12 },
  memberPoints: { fontFamily: fonts.displayBold, fontSize: 16, color: colors.pointsInk, marginRight: 6 },
  rewardGrid: { gap: 10 },
  tierGroup: { marginTop: 14 },
  tierHeader: { flexDirection: 'row', alignItems: 'baseline', gap: 8, marginBottom: 8 },
  tierTitle: { fontFamily: fonts.display, fontSize: 17, color: colors.ink },
  tierSub: { ...text.meta },
  logRow: { flexDirection: 'row', alignItems: 'flex-start', paddingVertical: 10, borderTopWidth: 1, borderTopColor: colors.line },
  logDeltaPill: { minWidth: 56, alignItems: 'center', backgroundColor: colors.doneSoft, borderRadius: radii.pill, paddingHorizontal: 8, paddingVertical: 4, marginRight: 12 },
  logDeltaPillNegative: { backgroundColor: colors.redoSoft },
  logDelta: { fontFamily: fonts.displayBold, fontSize: 15, color: colors.done },
  logDeltaNegative: { color: colors.redo },
  logCopy: { flex: 1 },
  logNote: { fontFamily: fonts.bodyBold, fontSize: 15, color: colors.ink },
  logMeta: { ...text.meta, fontSize: 12, marginTop: 2 },
  redemptionRow: { paddingVertical: 12, borderTopWidth: 1, borderTopColor: colors.line },
  redemptionHeader: { flexDirection: 'row', alignItems: 'center' },
  redemptionCopy: { flex: 1, marginHorizontal: 10 },
  redemptionTitle: { fontFamily: fonts.bodyHeavy, fontSize: 16, color: colors.ink },
  redemptionMeta: { ...text.meta, fontSize: 12, marginTop: 2 },
  redemptionActions: { flexDirection: 'row', gap: 8, marginTop: 10 },
  statusPill: { borderRadius: radii.pill, paddingHorizontal: 10, paddingVertical: 4 },
  statusPillText: { fontSize: 12, fontFamily: fonts.bodyHeavy },
  modalOverlay: { flex: 1, backgroundColor: 'rgba(27,27,58,0.45)', justifyContent: 'flex-end' },
  modalContent: { backgroundColor: colors.surface, borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: 20, maxHeight: '80%' },
  modalHeader: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 8 },
  modalTitle: { flex: 1, fontFamily: fonts.display, fontSize: 20, color: colors.ink },
  modalClose: { width: 44, height: 44, borderRadius: 14, backgroundColor: colors.ground, alignItems: 'center', justifyContent: 'center' },
});
