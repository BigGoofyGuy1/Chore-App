import { Reward } from '../types';

export type RewardTierKey = 'everyday' | 'weekend' | 'saveup';

export type RewardTier = {
  key: RewardTierKey;
  title: string;
  subtitle: string;
  minPoints: number;
};

// Point bands for grouping the store. Any reward lands in the band its cost falls in.
export const REWARD_TIERS: RewardTier[] = [
  { key: 'everyday', title: 'Everyday', subtitle: 'About a day of chores', minPoints: 0 },
  { key: 'weekend', title: 'Weekend', subtitle: 'A few days to a week', minPoints: 50 },
  { key: 'saveup', title: 'Save-up', subtitle: 'A few weeks of saving', minPoints: 250 },
];

export const SUGGESTED_REWARDS: { title: string; points: number }[] = [
  { title: '15 extra minutes of screen time', points: 10 },
  { title: 'Pick the car music or family movie', points: 15 },
  { title: 'Special snack or dessert', points: 15 },
  { title: 'Stay up 15 minutes late', points: 20 },
  { title: 'Skip one 5-point chore', points: 25 },
  { title: "Pick what's for dinner", points: 50 },
  { title: 'Breakfast in bed', points: 60 },
  { title: 'Ice cream run or park trip', points: 75 },
  { title: 'Friend over or sleepover', points: 100 },
  { title: 'Small toy, book or app (around $5)', points: 100 },
  { title: 'One on one outing with a parent', points: 250 },
  { title: 'Bigger toy or game (around $20)', points: 400 },
  { title: 'Pick a day trip (zoo, trampoline park)', points: 500 },
];

const normalizeTitle = (title: string) => title.trim().toLowerCase();

export const getRewardTier = (points: number): RewardTierKey => {
  let tier: RewardTierKey = REWARD_TIERS[0].key;
  for (const candidate of REWARD_TIERS) {
    if (points >= candidate.minPoints) tier = candidate.key;
  }
  return tier;
};

export const groupRewardsByTier = (rewards: Reward[]) =>
  REWARD_TIERS.map(tier => ({
    tier,
    rewards: rewards
      .filter(reward => getRewardTier(reward.points) === tier.key)
      .sort((a, b) => a.points - b.points || a.title.localeCompare(b.title)),
  })).filter(group => group.rewards.length > 0);

export const getMissingSuggestedRewards = (rewards: Reward[]) => {
  const existing = new Set(rewards.map(reward => normalizeTitle(reward.title)));
  return SUGGESTED_REWARDS.filter(reward => !existing.has(normalizeTitle(reward.title)));
};
