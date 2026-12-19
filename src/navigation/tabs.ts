import { NavIcon } from '../components/NavBtn';
import { Profile } from '../types';

/** Every screen the app can show. Settings has no tab of its own on phones. */
export type AppTab = 'Today' | 'Week' | 'Review' | 'Assign' | 'Store' | 'Planner' | 'Family' | 'Settings';

export type TabItem = { tab: AppTab; label: string; icon: NavIcon };

export const CHILD_TABS: TabItem[] = [
  { tab: 'Today', label: 'Today', icon: 'home' },
  { tab: 'Week', label: 'Week', icon: 'calendar' },
  { tab: 'Planner', label: 'Plan', icon: 'list' },
  { tab: 'Store', label: 'Store', icon: 'gift' },
];

export const PARENT_TABS: TabItem[] = [
  { tab: 'Review', label: 'Review', icon: 'checkmark-done' },
  { tab: 'Assign', label: 'Assign', icon: 'add-circle' },
  { tab: 'Planner', label: 'Plan', icon: 'calendar' },
  { tab: 'Store', label: 'Store', icon: 'gift' },
  { tab: 'Family', label: 'Family', icon: 'people' },
];

export const homeTabFor = (profile: Pick<Profile, 'role'>): AppTab =>
  profile.role === 'parent' ? 'Review' : 'Today';

/** Which screen a tapped notification opens. */
export const tabForNotification = (type: string): AppTab => {
  if (type === 'chore-submitted') return 'Review';
  if (type.startsWith('reward-')) return 'Store';
  return 'Today';
};
