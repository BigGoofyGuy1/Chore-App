import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import { clearChoreReminders, syncChoreReminders } from '../src/utils/choreReminders';
import { Chore, Profile } from '../src/types';

jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(),
  setItem: jest.fn(),
  removeItem: jest.fn(),
}));

jest.mock('expo-notifications', () => ({
  getPermissionsAsync: jest.fn(),
  scheduleNotificationAsync: jest.fn(),
  cancelScheduledNotificationAsync: jest.fn(),
  SchedulableTriggerInputTypes: { DATE: 'date' },
}));

const profile: Profile = {
  uid: 'child-a',
  displayName: 'Kid A',
  familyCode: 'FAM1',
  role: 'child',
};

const chore = (dueAt: Date): Chore => ({
  id: 'chore-a',
  title: 'Dishes',
  assignedTo: 'Kid A',
  assignedToUid: 'child-a',
  familyCode: 'FAM1',
  status: 'pending',
  repeat: 'none',
  points: 5,
  dueAt,
});

describe('local chore reminders', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    jest.setSystemTime(new Date(2026, 10, 4, 6, 0));
    jest.mocked(Notifications.getPermissionsAsync).mockResolvedValue(
      { status: 'granted' } as Awaited<ReturnType<typeof Notifications.getPermissionsAsync>>
    );
    jest.mocked(Notifications.scheduleNotificationAsync).mockResolvedValue('scheduled-1');
    jest.mocked(AsyncStorage.getItem).mockResolvedValue(null);
  });

  afterEach(() => jest.useRealTimers());

  test('does not schedule the morning alert after the chore is due', async () => {
    await syncChoreReminders(profile, [chore(new Date(2026, 10, 4, 6, 30))], {
      morningReminderHour: 7,
      morningReminderMinute: 0,
      finalReminderLeadMinutes: 15,
    });

    expect(Notifications.scheduleNotificationAsync).toHaveBeenCalledTimes(1);
    expect(Notifications.scheduleNotificationAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        trigger: expect.objectContaining({ date: new Date(2026, 10, 4, 6, 15) }),
      })
    );
  });

  test('cancels stored alerts when the account signs out', async () => {
    jest.mocked(AsyncStorage.getItem).mockResolvedValue(JSON.stringify({
      'chore-a': {
        dueAtMs: Date.now() + 3600000,
        morningId: 'morning-1',
        finalId: 'final-1',
      },
    }));

    await clearChoreReminders();

    expect(Notifications.cancelScheduledNotificationAsync).toHaveBeenCalledWith('morning-1');
    expect(Notifications.cancelScheduledNotificationAsync).toHaveBeenCalledWith('final-1');
    expect(AsyncStorage.removeItem).toHaveBeenCalledWith('choreReminderMap_v2');
  });

  test('does not duplicate alerts when two syncs overlap', async () => {
    let stored: string | null = null;
    jest.mocked(AsyncStorage.getItem).mockImplementation(async () => stored);
    jest.mocked(AsyncStorage.setItem).mockImplementation(async (_key, value) => {
      stored = value;
    });

    const dueAt = new Date(2026, 10, 5, 8, 0);
    await Promise.all([
      syncChoreReminders(profile, [chore(dueAt)]),
      syncChoreReminders(profile, [chore(dueAt)]),
    ]);

    expect(Notifications.scheduleNotificationAsync).toHaveBeenCalledTimes(2);
  });
});
