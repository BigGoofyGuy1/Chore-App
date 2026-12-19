import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';

let mockAuthCallback: ((user: unknown) => void) | null = null;
let mockMemberDoc: Record<string, unknown> | null = null;
let mockMemberListener: ((snap: unknown) => void) | null = null;
let mockResponseListener: ((response: unknown) => void) | null = null;
const mockSignOut = jest.fn(async () => {
  mockAuthCallback?.(null);
});

jest.mock('@react-native-firebase/auth', () => ({
  onAuthStateChanged: (_auth: unknown, cb: (user: unknown) => void) => {
    mockAuthCallback = cb;
    return () => undefined;
  },
  signOut: () => mockSignOut(),
}));

jest.mock('@react-native-firebase/firestore', () => ({
  collection: (_db: unknown, name: string) => ({ name }),
  doc: (col: { name: string }, id: string) => ({ path: `${col.name}/${id}` }),
  getDoc: async () => ({ exists: () => !!mockMemberDoc, data: () => mockMemberDoc }),
  onSnapshot: (_ref: unknown, next: (snap: unknown) => void) => {
    mockMemberListener = next;
    return () => undefined;
  },
}));

jest.mock('../src/firebase', () => ({ db: {}, auth: { currentUser: { isAnonymous: false } } }));

jest.mock('expo-notifications', () => {
  const sub = { remove: () => undefined };
  return {
    setNotificationHandler: jest.fn(),
    addNotificationReceivedListener: () => sub,
    addNotificationResponseReceivedListener: (cb: (response: unknown) => void) => {
      mockResponseListener = cb;
      return sub;
    },
    addPushTokenListener: () => sub,
    getLastNotificationResponseAsync: async () => null,
  };
});

jest.mock('@expo-google-fonts/fredoka', () => ({ useFonts: () => [true, null], Fredoka_600SemiBold: 1, Fredoka_700Bold: 1 }));
jest.mock('@expo-google-fonts/nunito', () => ({ Nunito_600SemiBold: 1, Nunito_700Bold: 1, Nunito_800ExtraBold: 1 }));

jest.mock('../src/utils/notifications', () => ({
  syncPrivatePushToken: jest.fn(async () => 'ExponentPushToken[x]'),
  getNotificationAccessState: jest.fn(async () => ({ granted: true })),
  openNotificationSettingsAsync: jest.fn(),
  clearPrivatePushToken: jest.fn(async () => undefined),
}));
jest.mock('../src/utils/choreReminders', () => ({
  syncChoreReminders: jest.fn(async () => undefined),
  clearChoreReminders: jest.fn(async () => undefined),
}));
jest.mock('../src/utils/callableFunctions', () => ({
  removeFamilyMember: jest.fn(),
  repairMyMembership: jest.fn(),
}));
jest.mock('../src/hooks/useFamilyData', () => ({
  useFamilyData: () => ({
    chores: [],
    choreTemplates: [],
    familyMembers: [],
    rewards: [],
    familySettings: { extraChores: {}, reminderSettings: {} },
    routines: [],
    routineCompletions: [],
    calendarEvents: [],
    loading: false,
    error: null,
  }),
}));
jest.mock('../src/hooks/useChoreActions', () => ({
  useChoreActions: () => ({ uploading: false, decidingChoreId: null }),
}));

// Each screen renders its name so the test can see which one is showing.
function mockScreen(name: string) {
  return function MockScreen() {
    const { Text } = require('react-native');
    return <Text>{`screen:${name}`}</Text>;
  };
}
jest.mock('../src/screens/ChildDashboard', () => ({ ChildDashboard: (props: { scope: string }) => mockScreen(`Child-${props.scope}`)() }));
jest.mock('../src/screens/ParentDashboard', () => ({ ParentDashboard: mockScreen('Review') }));
jest.mock('../src/screens/AssignScreen', () => ({ AssignScreen: mockScreen('Assign') }));
jest.mock('../src/screens/StoreScreen', () => ({ StoreScreen: mockScreen('Store') }));
jest.mock('../src/screens/PlannerScreen', () => ({ PlannerScreen: mockScreen('Planner') }));
jest.mock('../src/screens/FamilyScreen', () => ({ FamilyScreen: mockScreen('Family') }));
jest.mock('../src/screens/ParentSettingsScreen', () => ({ ParentSettingsScreen: mockScreen('Settings') }));
jest.mock('../src/components/ChoreDetailModal', () => ({ ChoreDetailModal: () => null }));
jest.mock('../src/components/ExtraChoreSheet', () => ({ ExtraChoreSheet: () => null }));
jest.mock('../src/components/AccountSheet', () => ({ AccountSheet: () => null }));
jest.mock('../src/components/UpdateBanner', () => ({ UpdateBanner: () => null }));

// eslint-disable-next-line import/first
import App from '../App';

const signIn = async (member: Record<string, unknown>) => {
  mockMemberDoc = member;
  await render(<App />);
  await act(async () => {
    mockAuthCallback?.({ uid: 'u1', isAnonymous: member.role === 'child', emailVerified: true });
  });
};

beforeEach(() => {
  mockAuthCallback = null;
  mockMemberListener = null;
  mockResponseListener = null;
  mockSignOut.mockClear();
});

describe('app shell', () => {
  it('opens a parent on Review with the parent tabs, and switches tabs', async () => {
    await signIn({ displayName: 'Mom', role: 'parent', familyCode: 'FAM' });
    expect(screen.getByText('screen:Review')).toBeTruthy();
    expect(screen.getByLabelText('Family')).toBeTruthy();
    expect(screen.queryByLabelText('Week')).toBeNull();
    await fireEvent.press(screen.getByLabelText('Store'));
    expect(screen.getByText('screen:Store')).toBeTruthy();
  });

  it('opens a kid on Today with the kid tabs', async () => {
    await signIn({ displayName: 'Ava', role: 'child', familyCode: 'FAM' });
    expect(screen.getByText('screen:Child-today')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Week'));
    expect(screen.getByText('screen:Child-week')).toBeTruthy();
    expect(screen.queryByLabelText('Family')).toBeNull();
  });

  it('opens the Store when a reward notification is tapped', async () => {
    await signIn({ displayName: 'Mom', role: 'parent', familyCode: 'FAM' });
    await act(async () => {
      mockResponseListener?.({ notification: { request: { content: { data: { type: 'reward-requested' } } } } });
    });
    expect(screen.getByText('screen:Store')).toBeTruthy();
  });

  it('signs the phone out when a parent removes this member', async () => {
    await signIn({ displayName: 'Ava', role: 'child', familyCode: 'FAM' });
    await act(async () => {
      mockMemberListener?.({ exists: () => false, metadata: { fromCache: false } });
    });
    expect(mockSignOut).toHaveBeenCalledTimes(1);
  });
});
