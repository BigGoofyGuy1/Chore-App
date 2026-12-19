import { Profile, Redemption } from '../src/types';

let mockDocs: Record<string, Record<string, unknown>> = {};
const mockWrites: Array<{ op: string; path: string; data: Record<string, unknown> }> = [];
let mockAuto = 0;

jest.mock('@react-native-firebase/firestore', () => ({
  collection: (_db: unknown, name: string) => ({ name }),
  doc: (col: { name: string }, id?: string) => ({ path: `${col.name}/${id ?? `auto${++mockAuto}`}` }),
  serverTimestamp: () => 'SERVER_TS',
  runTransaction: async (_db: unknown, fn: (tx: unknown) => Promise<void>) =>
    fn({
      get: async (ref: { path: string }) => ({
        exists: () => ref.path in mockDocs,
        id: ref.path.split('/')[1],
        data: () => mockDocs[ref.path],
      }),
      update: (ref: { path: string }, data: Record<string, unknown>) => mockWrites.push({ op: 'update', path: ref.path, data }),
      set: (ref: { path: string }, data: Record<string, unknown>) => mockWrites.push({ op: 'set', path: ref.path, data }),
    }),
}));

jest.mock('../src/firebase', () => ({ db: {} }));

// eslint-disable-next-line import/first
import { adjustPoints, approveRedemption, denyRedemption, requestReward } from '../src/utils/rewardActions';

const mom = { uid: 'mom', displayName: 'Mom', role: 'parent', familyCode: 'FAM' } as Profile;
const ava = { uid: 'ava', displayName: 'Ava', role: 'child', familyCode: 'FAM' } as Profile;
const request = { id: 'r1' } as Redemption;

beforeEach(() => {
  mockWrites.length = 0;
  mockDocs = {
    'members/ava': { points: 30, familyCode: 'FAM' },
    'rewards/movie': { title: 'Pick the movie', points: 20, familyCode: 'FAM' },
    'redemptions/r1': { status: 'pending', requesterUid: 'ava', requesterName: 'Ava', points: 20, rewardTitle: 'Pick the movie', familyCode: 'FAM' },
  };
});

describe('reward actions', () => {
  it('never takes points below zero', async () => {
    await adjustPoints(ava, -50, 'oops', mom);
    expect(mockWrites[0]).toMatchObject({ path: 'members/ava', data: { points: 0 } });
    expect(mockWrites[1].data).toMatchObject({ pointsDelta: -30, source: 'manual_adjustment', createdByName: 'Mom' });
  });

  it('files a pending request at the reward price', async () => {
    await requestReward(ava, { id: 'movie', title: 'x', points: 1, familyCode: 'FAM' });
    expect(mockWrites).toHaveLength(1);
    expect(mockWrites[0].data).toMatchObject({ status: 'pending', points: 20, rewardTitle: 'Pick the movie', requesterUid: 'ava' });
  });

  it('refuses a request the kid cannot afford', async () => {
    mockDocs['members/ava'].points = 5;
    await expect(requestReward(ava, { id: 'movie', title: 'x', points: 20, familyCode: 'FAM' })).rejects.toThrow('Not enough points');
  });

  it('charges the kid when a parent approves', async () => {
    await approveRedemption(request, mom);
    expect(mockWrites.find((w) => w.path === 'members/ava')?.data).toEqual({ points: 10 });
    expect(mockWrites.find((w) => w.path === 'redemptions/r1')?.data).toMatchObject({ status: 'approved', decidedByUid: 'mom' });
    expect(mockWrites.find((w) => w.path.startsWith('pointsLogs/'))?.data).toMatchObject({ pointsDelta: -20, source: 'redemption' });
  });

  it('denies without moving points, and only once', async () => {
    await denyRedemption(request, mom);
    expect(mockWrites).toEqual([expect.objectContaining({ path: 'redemptions/r1', data: expect.objectContaining({ status: 'denied' }) })]);
    mockDocs['redemptions/r1'].status = 'denied';
    await expect(denyRedemption(request, mom)).rejects.toThrow('already decided');
  });
});
