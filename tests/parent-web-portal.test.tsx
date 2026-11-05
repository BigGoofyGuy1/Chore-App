import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import { ParentWebPortal } from '../src/components/ParentWebPortal';
import { Chore, Profile } from '../src/types';

const parent: Profile = {
  uid: 'parent-1',
  displayName: 'Jamie Parent',
  familyCode: 'FAMILY1',
  role: 'parent',
};

const child: Profile = {
  uid: 'child-1',
  displayName: 'Sam Child',
  familyCode: 'FAMILY1',
  role: 'child',
};

const submittedChore: Chore = {
  id: 'chore-1',
  title: 'Load dishwasher',
  assignedTo: child.displayName,
  assignedToUid: child.uid,
  familyCode: 'FAMILY1',
  status: 'submitted',
  repeat: 'none',
  points: 5,
};

describe('ParentWebPortal', () => {
  it('shows household context and routes quick actions', async () => {
    const onTabChange = jest.fn();
    const screen = await render(
      <ParentWebPortal
        activeTab="Review"
        chores={[submittedChore]}
        familyMembers={[parent, child]}
        onSignOut={jest.fn()}
        onTabChange={onTabChange}
        profile={parent}
      >
        <></>
      </ParentWebPortal>
    );

    expect(screen.getByText('Parent portal')).toBeTruthy();
    expect(screen.getByText('Family overview')).toBeTruthy();
    expect(screen.getByText('FAMILY1')).toBeTruthy();
    expect(screen.getByLabelText('Review, 1 awaiting review')).toBeTruthy();

    fireEvent.press(screen.getByText('Assign chore'));
    expect(onTabChange).toHaveBeenCalledWith('Assign');
  });
});
