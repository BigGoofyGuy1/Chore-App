import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';

import { RoutinePlanner } from '../src/components/RoutinePlanner';
import { SchedulePlanner } from '../src/components/SchedulePlanner';
import { TodayPlannerCard } from '../src/components/TodayPlannerCard';
import { Profile, Routine } from '../src/types';

const mockSetDoc = jest.fn().mockResolvedValue(undefined);

jest.mock('@react-native-firebase/firestore', () => ({
  addDoc: jest.fn(),
  collection: jest.fn((_db, name) => name),
  deleteDoc: jest.fn(),
  doc: jest.fn((_collection, id) => id),
  serverTimestamp: jest.fn(() => 'server-time'),
  setDoc: (...args: unknown[]) => mockSetDoc(...args),
  updateDoc: jest.fn(),
}));

jest.mock('../src/firebase', () => ({
  db: {},
  timestampFromDate: (date: Date) => date,
}));

const child: Profile = {
  uid: 'child-1',
  displayName: 'Alex',
  familyCode: 'FAM1',
  role: 'child',
  points: 0,
};

const parent: Profile = {
  uid: 'parent-1',
  displayName: 'Parent',
  familyCode: 'FAM1',
  role: 'parent',
  points: 0,
};

describe('family planner UI', () => {
  beforeEach(() => mockSetDoc.mockClear());

  it('lets a child check an item in today’s assigned routine', async () => {
    const routine: Routine = {
      id: 'morning-1',
      title: 'School morning',
      familyCode: 'FAM1',
      assignedToUid: child.uid,
      assignedToName: child.displayName,
      timeOfDay: 'morning',
      weekdays: [new Date().getDay() as Routine['weekdays'][number]],
      items: [{ id: 'brush', label: 'Brush teeth' }],
      active: true,
    };
    const { getByRole, getByText } = await render(
      <TodayPlannerCard profile={child} routines={[routine]} completions={[]} calendarEvents={[]} />
    );

    expect(getByText('School morning')).toBeOnTheScreen();
    await act(async () => {
      fireEvent.press(getByRole('checkbox'));
    });
    await waitFor(() => expect(mockSetDoc).toHaveBeenCalledTimes(1));
    expect(mockSetDoc.mock.calls[0][1]).toMatchObject({
      routineId: routine.id,
      assignedToUid: child.uid,
      completedItemIds: ['brush'],
    });
  });

  it('shows parent creation entry points and all calendar view options', async () => {
    const routineView = await render(
      <RoutinePlanner profile={parent} familyMembers={[parent, child]} routines={[]} />
    );
    expect(routineView.getByText('No routines yet')).toBeOnTheScreen();
    expect(routineView.getByText('New routine')).toBeOnTheScreen();
    await routineView.unmount();

    const scheduleView = await render(
      <SchedulePlanner profile={parent} familyMembers={[parent, child]} events={[]} />
    );
    expect(scheduleView.getByText('New event')).toBeOnTheScreen();
    expect(scheduleView.getByText('Day')).toBeOnTheScreen();
    expect(scheduleView.getByText('Week')).toBeOnTheScreen();
    expect(scheduleView.getByText('Month')).toBeOnTheScreen();
  });
});
