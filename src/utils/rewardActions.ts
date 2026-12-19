import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDocs,
  query,
  runTransaction,
  serverTimestamp,
  updateDoc,
  where,
} from '@react-native-firebase/firestore';
import { db } from '../firebase';
import { Profile, Redemption, Reward } from '../types';
import { snapshotExists } from './firestoreSnapshot';
import { getMissingSuggestedRewards } from './rewardTiers';

// Everything the Store tab writes: rewards, reward goals, point adjustments
// and reward requests. The screen only collects input and shows results.

export const addReward = (familyCode: string, title: string, points: number) =>
  addDoc(collection(db, 'rewards'), { title, points, familyCode });

export const deleteReward = (rewardId: string) => deleteDoc(doc(collection(db, 'rewards'), rewardId));

/**
 * Add the suggested rewards this family doesn't have yet. Re-reads the family's
 * rewards first so a store that hasn't finished loading can't add duplicates.
 * Never throws: `error` is set if it stopped part way.
 */
export const addMissingSuggestedRewards = async (familyCode: string) => {
  let added = 0;
  let total = 0;
  try {
    const existingSnap = await getDocs(query(collection(db, 'rewards'), where('familyCode', '==', familyCode)));
    const toAdd = getMissingSuggestedRewards(
      existingSnap.docs.map((d) => ({ id: d.id, ...d.data() } as Reward))
    );
    total = toAdd.length;
    for (const reward of toAdd) {
      await addReward(familyCode, reward.title, reward.points);
      added += 1;
    }
    return { added, total, error: null as unknown };
  } catch (error) {
    return { added, total, error };
  }
};

/** Pin a reward as this member's savings goal, or unpin it if it already is. */
export const togglePinnedReward = (member: Profile, rewardId: string) =>
  updateDoc(doc(collection(db, 'members'), member.uid), {
    pinnedRewardId: member.pinnedRewardId === rewardId ? null : rewardId,
  });

/** A parent adds or removes points by hand. Points never go below zero. */
export const adjustPoints = async (member: Profile, delta: number, note: string, parent: Profile) => {
  await runTransaction(db, async (transaction) => {
    const memberRef = doc(collection(db, 'members'), member.uid);
    const logRef = doc(collection(db, 'pointsLogs'));

    const memberSnap = await transaction.get(memberRef);
    if (!snapshotExists(memberSnap)) throw new Error('Member does not exist.');

    const currentPoints = (memberSnap.data() as Profile).points || 0;
    const nextPoints = Math.max(0, currentPoints + delta);
    const appliedDelta = nextPoints - currentPoints;
    if (appliedDelta === 0) throw new Error('No points to adjust.');

    transaction.update(memberRef, { points: nextPoints });
    transaction.set(logRef, {
      familyCode: member.familyCode,
      memberUid: member.uid,
      memberName: member.displayName,
      pointsDelta: appliedDelta,
      note,
      createdAt: serverTimestamp(),
      createdByUid: parent.uid,
      createdByName: parent.displayName,
      source: 'manual_adjustment',
    });
  });
};

/** A kid asks for a reward. Points move only when a parent approves it. */
export const requestReward = async (profile: Profile, reward: Reward) => {
  await runTransaction(db, async (transaction) => {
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

    const currentPoints = (memberSnap.data() as Profile).points || 0;
    const cost = latestReward.points;
    if (!Number.isInteger(cost) || cost <= 0) {
      throw new Error('Reward has an invalid point cost.');
    }
    if (currentPoints < cost) {
      throw new Error('Not enough points to request this reward.');
    }

    transaction.set(doc(collection(db, 'redemptions')), {
      rewardId: latestReward.id,
      rewardTitle: latestReward.title,
      points: cost,
      requesterUid: profile.uid,
      requesterName: profile.displayName,
      familyCode: profile.familyCode,
      status: 'pending',
      createdAt: serverTimestamp(),
    });
  });
};

const decision = (parent: Profile, status: 'approved' | 'denied') => ({
  status,
  decidedAt: serverTimestamp(),
  decidedByUid: parent.uid,
  decidedByName: parent.displayName,
});

/** A parent approves a reward request: the kid pays the points now. */
export const approveRedemption = async (redemption: Redemption, parent: Profile) => {
  await runTransaction(db, async (transaction) => {
    const redemptionRef = doc(collection(db, 'redemptions'), redemption.id);
    const redemptionSnap = await transaction.get(redemptionRef);
    if (!snapshotExists(redemptionSnap)) throw new Error('Request not found.');

    const latest = redemptionSnap.data() as Redemption;
    if (latest.status !== 'pending') throw new Error('Request already decided.');

    const memberRef = doc(collection(db, 'members'), latest.requesterUid);
    const memberSnap = await transaction.get(memberRef);
    if (!snapshotExists(memberSnap)) throw new Error('Member not found.');

    const currentPoints = (memberSnap.data() as Profile).points || 0;
    const cost = Math.abs(latest.points || 0);
    if (currentPoints < cost) throw new Error('Insufficient points to approve.');

    transaction.update(memberRef, { points: currentPoints - cost });
    transaction.update(redemptionRef, decision(parent, 'approved'));
    transaction.set(doc(collection(db, 'pointsLogs')), {
      familyCode: latest.familyCode,
      memberUid: latest.requesterUid,
      memberName: latest.requesterName,
      pointsDelta: -cost,
      note: `Reward redeemed: ${latest.rewardTitle}`,
      createdAt: serverTimestamp(),
      createdByUid: parent.uid,
      createdByName: parent.displayName,
      source: 'redemption',
    });
  });
};

export const denyRedemption = async (redemption: Redemption, parent: Profile) => {
  await runTransaction(db, async (transaction) => {
    const redemptionRef = doc(collection(db, 'redemptions'), redemption.id);
    const redemptionSnap = await transaction.get(redemptionRef);
    if (!snapshotExists(redemptionSnap)) throw new Error('Request not found.');
    const latest = redemptionSnap.data() as Redemption;
    if (latest.status !== 'pending') throw new Error('Request already decided.');
    transaction.update(redemptionRef, decision(parent, 'denied'));
  });
};
