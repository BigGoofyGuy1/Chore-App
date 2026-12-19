import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { ParentDashboard } from '../src/screens/ParentDashboard';
import { ParentSettingsScreen } from '../src/screens/ParentSettingsScreen';
import { FamilyScreen } from '../src/screens/FamilyScreen';
import { Profile } from '../src/types';
import { buildFamilySettings } from '../src/utils/familySettings';

jest.mock('@react-native-firebase/firestore', () => ({
  collection: jest.fn(),
  doc: jest.fn(),
  serverTimestamp: jest.fn(),
  setDoc: jest.fn(),
}));

jest.mock('../src/firebase', () => ({ db: {} }));

jest.mock('../src/utils/callableFunctions', () => ({
  sendChoreReminders: jest.fn(),
}));

jest.mock('../src/utils/sendPushNotification', () => ({
  sendPushNotification: jest.fn(),
  triggerHapticSuccess: jest.fn(),
}));

jest.mock('../src/components/InviteCard', () => {
  const ReactModule = require('react');
  const { Text } = require('react-native');

  return {
    InviteCard: ({ familyCode }: { familyCode: string }) =>
      ReactModule.createElement(Text, null, `Invite Someone ${familyCode}`),
  };
});

const parentProfile: Profile = {
  uid: 'parent-1',
  displayName: 'Parent',
  role: 'parent',
  familyCode: 'FAMILY1',
  points: 0,
};

describe('ParentDashboard', () => {
  it('keeps family invites out of the Review dashboard', async () => {
    const { queryByText } = await render(
      <ParentDashboard
        profile={parentProfile}
        chores={[]}
        familyMembers={[parentProfile]}
        onPressChore={jest.fn()}
        onApprove={jest.fn().mockResolvedValue(undefined)}
      />
    );

    expect(queryByText(/Invite Someone/)).toBeNull();
  });

  it('pulls to refresh the Review dashboard', async () => {
    let finish: () => void = () => undefined;
    const onRefresh = jest.fn(() => new Promise<void>((resolve) => { finish = resolve; }));
    const screen = await render(
      <ParentDashboard
        profile={parentProfile}
        chores={[]}
        familyMembers={[parentProfile]}
        onPressChore={jest.fn()}
        onApprove={jest.fn().mockResolvedValue(undefined)}
        onRefresh={onRefresh}
      />
    );

    const control = () => screen.getByTestId('review-scroll').props.refreshControl;
    await act(async () => { control().props.onRefresh(); });
    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(control().props.refreshing).toBe(true);

    await act(async () => { finish(); });
    expect(control().props.refreshing).toBe(false);
  });

  it('shows family invites inside Parent Settings', async () => {
    const { getByText } = await render(
      <ParentSettingsScreen
        profile={parentProfile}
        chores={[]}
        familyMembers={[parentProfile]}
        familySettings={buildFamilySettings(parentProfile.familyCode)}
      />
    );

    expect(getByText(`Invite Someone ${parentProfile.familyCode}`)).toBeOnTheScreen();
  });

  it('shows the settings gear on the parent Family screen', async () => {
    const onOpenSettings = jest.fn();
    const { getByLabelText, queryByText } = await render(
      <FamilyScreen
        profile={parentProfile}
        familyMembers={[]}
        onSignOut={jest.fn()}
        onOpenSettings={onOpenSettings}
      />
    );

    expect(queryByText(/Invite Someone/)).toBeNull();
    expect(getByLabelText('Parent, parent, 0 points')).toBeOnTheScreen();
    fireEvent.press(getByLabelText('Open parent settings'));
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
  });

  it('keeps settings accessible while a legacy parent role is being repaired', async () => {
    const onOpenSettings = jest.fn();
    const legacyParent = { ...parentProfile, role: 'Parent' as Profile['role'] };
    const { getByLabelText } = await render(
      <FamilyScreen
        profile={legacyParent}
        familyMembers={[]}
        onSignOut={jest.fn()}
        onOpenSettings={onOpenSettings}
      />
    );

    fireEvent.press(getByLabelText('Open parent settings'));
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
  });

  describe('removing family members', () => {
    const kid: Profile = { uid: 'kid-1', displayName: 'Maya', role: 'child', familyCode: 'FAMILY1', points: 120 };
    const otherParent: Profile = { uid: 'parent-2', displayName: 'Sam', role: 'parent', familyCode: 'FAMILY1', points: 0 };
    const members = [parentProfile, otherParent, kid];

    it('lets the family creator remove kids and other parents, but not themselves', async () => {
      const { getByLabelText, queryByLabelText } = await render(
        <FamilyScreen
          profile={parentProfile}
          familyMembers={members}
          onSignOut={jest.fn()}
          ownerUid={parentProfile.uid}
          onRemoveMember={jest.fn().mockResolvedValue(undefined)}
        />
      );
      expect(getByLabelText('Remove Maya from the family')).toBeOnTheScreen();
      expect(getByLabelText('Remove Sam from the family')).toBeOnTheScreen();
      expect(queryByLabelText('Remove Parent from the family')).toBeNull();
    });

    it('lets a second parent remove kids only', async () => {
      const { getByLabelText, queryByLabelText } = await render(
        <FamilyScreen
          profile={otherParent}
          familyMembers={members}
          onSignOut={jest.fn()}
          ownerUid={parentProfile.uid}
          onRemoveMember={jest.fn().mockResolvedValue(undefined)}
        />
      );
      expect(getByLabelText('Remove Maya from the family')).toBeOnTheScreen();
      expect(queryByLabelText('Remove Parent from the family')).toBeNull();
      expect(queryByLabelText('Remove Sam from the family')).toBeNull();
    });

    it('shows no remove buttons to kids', async () => {
      const { queryByLabelText } = await render(
        <FamilyScreen profile={kid} familyMembers={[kid]} onSignOut={jest.fn()} ownerUid={parentProfile.uid} />
      );
      expect(queryByLabelText(/Remove .* from the family/)).toBeNull();
    });

    it('asks before removing and then calls onRemoveMember', async () => {
      const { Alert } = require('react-native');
      const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
      const onRemoveMember = jest.fn().mockResolvedValue(undefined);
      const { getByLabelText } = await render(
        <FamilyScreen
          profile={parentProfile}
          familyMembers={members}
          onSignOut={jest.fn()}
          ownerUid={parentProfile.uid}
          onRemoveMember={onRemoveMember}
        />
      );
      fireEvent.press(getByLabelText('Remove Maya from the family'));
      expect(onRemoveMember).not.toHaveBeenCalled();
      const [title, message, buttons] = alertSpy.mock.calls[0] as [string, string, { text: string; onPress?: () => void }[]];
      expect(title).toBe('Remove Maya?');
      expect(message).toContain('120 points');
      buttons.find((button) => button.text === 'Remove')?.onPress?.();
      expect(onRemoveMember).toHaveBeenCalledWith(kid);
      alertSpy.mockRestore();
    });
  });
});
