const { after, before, beforeEach, describe, test } = require('node:test');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} = require('@firebase/rules-unit-testing');
const {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} = require('firebase/firestore');
const { getBytes, ref, uploadBytes } = require('firebase/storage');

// Match .firebaserc so Storage's Firestore lookups hit the seeded emulator project.
const PROJECT_ID = 'goofy-chore-app';
const FAMILY = 'FAM1';
let testEnv;

const member = (familyCode, displayName, role, pushToken) => ({
  familyCode,
  displayName,
  role,
  points: 0,
  ...(pushToken ? { pushToken } : {}),
});

const chore = (assignedToUid, assignedTo, extra = {}) => ({
  familyCode: FAMILY,
  title: 'Test chore',
  status: 'pending',
  points: 5,
  assignedToUid,
  assignedTo,
  isBounty: false,
  archivedAt: null,
  ...extra,
});

async function seedFirestore() {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const database = context.firestore();
    await Promise.all([
      setDoc(
        doc(database, 'members/parent'),
        member(FAMILY, 'Parent', 'parent', 'ExponentPushToken[legacy-parent]')
      ),
      setDoc(doc(database, 'members/child-a'), member(FAMILY, 'Kid A', 'child')),
      setDoc(doc(database, 'members/child-b'), member(FAMILY, 'Kid B', 'child')),
      setDoc(doc(database, 'members/outsider'), member('FAM2', 'Other Kid', 'child')),
      setDoc(doc(database, 'chores/own-chore'), chore('child-a', 'Kid A')),
      setDoc(doc(database, 'chores/sibling-chore'), chore('child-b', 'Kid B')),
      setDoc(
        doc(database, 'chores/bounty-chore'),
        chore(null, '', { isBounty: true })
      ),
      setDoc(doc(database, 'chores/legacy-chore'), chore(null, 'Kid A')),
      setDoc(doc(database, 'choreTemplates/template-1'), {
        familyCode: FAMILY,
        title: 'Private parent template',
      }),
      setDoc(doc(database, 'routines/own-routine'), {
        familyCode: FAMILY,
        title: 'School morning',
        assignedToUid: 'child-a',
        assignedToName: 'Kid A',
      }),
      setDoc(doc(database, 'routines/sibling-routine'), {
        familyCode: FAMILY,
        title: 'Bedtime',
        assignedToUid: 'child-b',
        assignedToName: 'Kid B',
      }),
      setDoc(doc(database, 'calendarEvents/family-event'), {
        familyCode: FAMILY,
        title: 'Football game',
        startAt: new Date('2026-09-28T22:00:00.000Z'),
        endAt: new Date('2026-09-29T00:00:00.000Z'),
      }),
      setDoc(doc(database, 'memberPrivate/child-a'), {
        familyCode: FAMILY,
        pushToken: 'ExponentPushToken[child-a]',
        updatedAt: new Date(),
      }),
      setDoc(doc(database, 'memberPrivate/child-b'), {
        familyCode: FAMILY,
        pushToken: 'ExponentPushToken[child-b]',
        updatedAt: new Date(),
      }),
    ]);
  });
}

before(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      host: '127.0.0.1',
      port: 8080,
      rules: readFileSync(join(process.cwd(), 'firestore.rules'), 'utf8'),
    },
    storage: {
      host: '127.0.0.1',
      port: 9199,
      rules: readFileSync(join(process.cwd(), 'storage.rules'), 'utf8'),
    },
  });
});

beforeEach(async () => {
  await testEnv.clearFirestore();
  await testEnv.clearStorage();
  await seedFirestore();
});

after(async () => {
  await testEnv.cleanup();
});

describe('Firestore family privacy', () => {
  test('parents can read every family chore while children only see eligible chores', async () => {
    const parentDb = testEnv.authenticatedContext('parent').firestore();
    const childDb = testEnv.authenticatedContext('child-a').firestore();

    await assertSucceeds(getDoc(doc(parentDb, 'chores/sibling-chore')));
    await assertSucceeds(getDoc(doc(childDb, 'chores/own-chore')));
    await assertSucceeds(getDoc(doc(childDb, 'chores/legacy-chore')));
    await assertSucceeds(getDoc(doc(childDb, 'chores/bounty-chore')));
    await assertFails(getDoc(doc(childDb, 'chores/sibling-chore')));
  });

  test('child queries must prove assignment instead of listing the family', async () => {
    const childDb = testEnv.authenticatedContext('child-a').firestore();
    const assignedQuery = query(
      collection(childDb, 'chores'),
      where('familyCode', '==', FAMILY),
      where('assignedToUid', '==', 'child-a')
    );
    const broadFamilyQuery = query(
      collection(childDb, 'chores'),
      where('familyCode', '==', FAMILY)
    );

    await assertSucceeds(getDocs(assignedQuery));
    await assertFails(getDocs(broadFamilyQuery));
  });

  test('push tokens are private to the member and family parents', async () => {
    const parentDb = testEnv.authenticatedContext('parent').firestore();
    const childDb = testEnv.authenticatedContext('child-a').firestore();

    await assertSucceeds(getDoc(doc(childDb, 'memberPrivate/child-a')));
    await assertFails(getDoc(doc(childDb, 'memberPrivate/child-b')));
    await assertFails(getDoc(doc(childDb, 'members/parent')));
    await assertSucceeds(getDoc(doc(parentDb, 'memberPrivate/child-b')));
    await assertSucceeds(getDoc(doc(parentDb, 'members/child-b')));
    await assertFails(updateDoc(doc(childDb, 'members/child-a'), { pushToken: 'secret' }));
    await assertSucceeds(
      setDoc(doc(childDb, 'memberPrivate/child-a'), {
        familyCode: FAMILY,
        pushToken: 'ExponentPushToken[new-child-a]',
        fcmToken: 'native-fcm-token-child-a',
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      setDoc(doc(childDb, 'memberPrivate/child-a'), {
        familyCode: FAMILY,
        pushToken: 'ExponentPushToken[new-child-a]',
        fcmToken: 42,
        updatedAt: serverTimestamp(),
      })
    );
  });

  test('chore templates remain parent-only', async () => {
    const parentDb = testEnv.authenticatedContext('parent').firestore();
    const childDb = testEnv.authenticatedContext('child-a').firestore();

    await assertSucceeds(getDoc(doc(parentDb, 'choreTemplates/template-1')));
    await assertFails(getDoc(doc(childDb, 'choreTemplates/template-1')));
  });

  test('parents can give late credit for a missed chore, but kids cannot turn it in', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(
        doc(context.firestore(), 'chores/tpl_2026-12-10'),
        chore('child-a', 'Kid A', { status: 'missed', scheduledDate: '2026-12-10' })
      );
    });
    const parentDb = testEnv.authenticatedContext('parent').firestore();
    const childDb = testEnv.authenticatedContext('child-a').firestore();
    const missedRef = (database) => doc(database, 'chores/tpl_2026-12-10');

    await assertFails(updateDoc(missedRef(childDb), {
      status: 'submitted',
      photoUrls: [],
      completedBy: 'Kid A',
      completedByUid: 'child-a',
      completedAt: serverTimestamp(),
    }));
    await assertFails(updateDoc(missedRef(childDb), { status: 'in_progress', steps: [] }));

    // Credit without the matching points change is refused.
    await assertFails(updateDoc(missedRef(parentDb), { status: 'approved', lateCredit: true }));

    const batch = writeBatch(parentDb);
    batch.update(missedRef(parentDb), {
      status: 'approved',
      completedAt: serverTimestamp(),
      lateCredit: true,
    });
    batch.update(doc(parentDb, 'members/child-a'), { points: 5 });
    await assertSucceeds(batch.commit());
  });

  test('kids cannot make, price, or approve their own extra chores', async () => {
    const extraChore = chore('child-a', 'Kid A', {
      status: 'submitted',
      points: 0,
      isExtra: true,
      extraSource: 'custom',
      required: false,
      completedBy: 'Kid A',
      completedByUid: 'child-a',
      photoUrls: [],
    });
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'chores/extra-1'), extraChore);
    });
    const parentDb = testEnv.authenticatedContext('parent').firestore();
    const childDb = testEnv.authenticatedContext('child-a').firestore();
    const siblingDb = testEnv.authenticatedContext('child-b').firestore();
    const extraRef = (database) => doc(database, 'chores/extra-1');

    // Kids can't create chores themselves; the server function does it.
    await assertFails(setDoc(doc(childDb, 'chores/kid-made'), { ...extraChore, status: 'pending' }));
    // Kids can read their own extra, and attach a photo while it waits.
    await assertSucceeds(getDoc(extraRef(childDb)));
    await assertSucceeds(updateDoc(extraRef(childDb), { photoUrls: ['https://example.com/a.jpg'] }));
    await assertFails(updateDoc(extraRef(siblingDb), { photoUrls: [] }));
    // ...but can't set points or approve.
    await assertFails(updateDoc(extraRef(childDb), { points: 50 }));
    await assertFails(updateDoc(extraRef(childDb), { photoUrls: [], points: 50 }));
    await assertFails(updateDoc(extraRef(childDb), { status: 'approved' }));
    const kidBatch = writeBatch(childDb);
    kidBatch.update(extraRef(childDb), { status: 'approved', points: 5 });
    kidBatch.update(doc(childDb, 'members/child-a'), { points: 5 });
    await assertFails(kidBatch.commit());

    // A parent sets the points in the same write that approves, and the
    // member's points must go up by exactly that much.
    const wrong = writeBatch(parentDb);
    wrong.update(extraRef(parentDb), { status: 'approved', points: 8 });
    wrong.update(doc(parentDb, 'members/child-a'), { points: 5 });
    await assertFails(wrong.commit());

    const right = writeBatch(parentDb);
    right.update(extraRef(parentDb), { status: 'approved', points: 8, completedAt: serverTimestamp() });
    right.update(doc(parentDb, 'members/child-a'), { points: 8 });
    await assertSucceeds(right.commit());
    // Once approved, no more photo edits from the kid.
    await assertFails(updateDoc(extraRef(childDb), { photoUrls: [] }));
  });

  test('only extra chores can be declined', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(
        doc(context.firestore(), 'chores/extra-2'),
        chore('child-a', 'Kid A', { status: 'submitted', isExtra: true, completedByUid: 'child-a' })
      );
      await setDoc(
        doc(context.firestore(), 'chores/assigned-submitted'),
        chore('child-a', 'Kid A', { status: 'submitted', completedByUid: 'child-a' })
      );
    });
    const parentDb = testEnv.authenticatedContext('parent').firestore();
    const childDb = testEnv.authenticatedContext('child-a').firestore();

    await assertFails(updateDoc(doc(childDb, 'chores/extra-2'), { status: 'declined' }));
    await assertFails(updateDoc(doc(parentDb, 'chores/assigned-submitted'), { status: 'declined' }));
    await assertSucceeds(updateDoc(doc(parentDb, 'chores/extra-2'), {
      status: 'declined',
      feedback: '',
      declinedAt: serverTimestamp(),
    }));
    // A declined extra can't be turned back in by the kid.
    await assertFails(updateDoc(doc(childDb, 'chores/extra-2'), {
      status: 'submitted',
      photoUrls: [],
      completedBy: 'Kid A',
      completedByUid: 'child-a',
      completedAt: serverTimestamp(),
    }));
  });

  test('parents control the extra chore switch and daily limit', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'families/FAM1'), {
        familyCode: FAMILY,
        ownerUid: 'parent',
        createdAt: new Date(0),
      });
    });
    const parentDb = testEnv.authenticatedContext('parent').firestore();
    const childDb = testEnv.authenticatedContext('child-a').firestore();
    const settings = (database, extraChores) => setDoc(doc(database, 'families/FAM1'), {
      familyCode: FAMILY,
      extraChores,
      updatedAt: serverTimestamp(),
      updatedByUid: database === parentDb ? 'parent' : 'child-a',
      updatedByName: database === parentDb ? 'Parent' : 'Kid A',
    }, { merge: true });

    await assertSucceeds(settings(parentDb, { dailyLimit: 5, disabledUids: ['child-b'] }));
    await assertFails(settings(parentDb, { dailyLimit: 0, disabledUids: [] }));
    await assertFails(settings(parentDb, { dailyLimit: 3, disabledUids: [], pointsPerExtra: 100 }));
    await assertFails(settings(childDb, { dailyLimit: 10, disabledUids: [] }));
    await assertSucceeds(getDoc(doc(childDb, 'families/FAM1')));
  });

  test('parents can atomically create a routine template and its first occurrence', async () => {
    const parentDb = testEnv.authenticatedContext('parent').firestore();
    const templateRef = doc(parentDb, 'choreTemplates/routine-1');
    const occurrenceRef = doc(parentDb, 'chores/routine-1_2026-08-24');
    const batch = writeBatch(parentDb);

    batch.set(templateRef, {
      familyCode: FAMILY,
      title: 'Weekday routine',
      description: 'Regression fixture',
      points: 5,
      assignedTo: 'Kid A',
      assignedToUid: 'child-a',
      isBounty: false,
      required: true,
      steps: [],
      schedule: { weekdays: [1, 2, 3, 4, 5], hour: 18, minute: 0, timezone: 'America/Chicago' },
      nextDueAt: new Date('2026-08-25T23:00:00.000Z'),
      active: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      createdByUid: 'parent',
      createdByName: 'Parent',
    });
    batch.set(
      occurrenceRef,
      chore('child-a', 'Kid A', {
        templateId: templateRef.id,
        scheduledDate: '2026-08-24',
        required: true,
        archived: false,
        createdAt: serverTimestamp(),
      })
    );

    await assertSucceeds(batch.commit());
    await assertSucceeds(getDoc(templateRef));
    await assertSucceeds(getDoc(occurrenceRef));
  });

  test('children only see and complete their own daily routines', async () => {
    const parentDb = testEnv.authenticatedContext('parent').firestore();
    const childDb = testEnv.authenticatedContext('child-a').firestore();
    const siblingDb = testEnv.authenticatedContext('child-b').firestore();
    const completionRef = doc(childDb, 'routineCompletions/own-routine_child-a_2026-09-28');

    await assertSucceeds(getDoc(doc(parentDb, 'routines/sibling-routine')));
    await assertSucceeds(getDoc(doc(childDb, 'routines/own-routine')));
    await assertFails(getDoc(doc(childDb, 'routines/sibling-routine')));
    await assertSucceeds(setDoc(completionRef, {
      routineId: 'own-routine',
      familyCode: FAMILY,
      assignedToUid: 'child-a',
      dateKey: '2026-09-28',
      completedItemIds: ['brush'],
      updatedAt: serverTimestamp(),
      updatedByUid: 'child-a',
    }));
    await assertSucceeds(getDoc(completionRef));
    await assertFails(getDoc(doc(siblingDb, 'routineCompletions/own-routine_child-a_2026-09-28')));
    await assertFails(setDoc(doc(childDb, 'routineCompletions/sibling-forged'), {
      routineId: 'sibling-routine',
      familyCode: FAMILY,
      assignedToUid: 'child-b',
      dateKey: '2026-09-28',
      completedItemIds: ['bed'],
      updatedAt: serverTimestamp(),
      updatedByUid: 'child-a',
    }));
  });

  test('calendar events are family-readable and parent-managed', async () => {
    const parentDb = testEnv.authenticatedContext('parent').firestore();
    const childDb = testEnv.authenticatedContext('child-a').firestore();
    const outsiderDb = testEnv.authenticatedContext('outsider').firestore();
    const eventRef = doc(parentDb, 'calendarEvents/band-practice');
    const eventData = {
      title: 'Band practice',
      familyCode: FAMILY,
      startAt: new Date('2026-09-28T22:00:00.000Z'),
      endAt: new Date('2026-09-28T23:30:00.000Z'),
      allDay: false,
      repeat: 'weekly',
      assignedToUids: ['child-a'],
      category: 'activity',
      location: 'School',
      notes: 'Bring instrument',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      createdByUid: 'parent',
      createdByName: 'Parent',
    };

    await assertSucceeds(setDoc(eventRef, eventData));
    await assertSucceeds(getDoc(doc(childDb, 'calendarEvents/band-practice')));
    await assertFails(getDoc(doc(outsiderDb, 'calendarEvents/band-practice')));
    await assertFails(setDoc(doc(childDb, 'calendarEvents/child-created'), eventData));
  });
});

describe('Storage proof privacy', () => {
  const proofPath = `choreProofs/${FAMILY}/own-chore/proof.jpg`;
  const proofMetadata = {
    contentType: 'image/jpeg',
    customMetadata: {
      choreId: 'own-chore',
      uploaderUid: 'child-a',
    },
  };

  test('assigned children can upload and parents can read proof photos', async () => {
    const childStorage = testEnv.authenticatedContext('child-a').storage();
    const parentStorage = testEnv.authenticatedContext('parent').storage();

    await assertSucceeds(
      uploadBytes(ref(childStorage, proofPath), new Uint8Array([1, 2, 3]), proofMetadata)
    );
    await assertSucceeds(getBytes(ref(parentStorage, proofPath)));
  });

  test('siblings and outsiders cannot upload or read another child proof', async () => {
    const childStorage = testEnv.authenticatedContext('child-a').storage();
    const siblingStorage = testEnv.authenticatedContext('child-b').storage();
    const outsiderStorage = testEnv.authenticatedContext('outsider').storage();

    await assertSucceeds(
      uploadBytes(ref(childStorage, proofPath), new Uint8Array([1, 2, 3]), proofMetadata)
    );
    await assertFails(getBytes(ref(siblingStorage, proofPath)));
    await assertFails(getBytes(ref(outsiderStorage, proofPath)));
    await assertFails(
      uploadBytes(
        ref(siblingStorage, `choreProofs/${FAMILY}/own-chore/sibling.jpg`),
        new Uint8Array([1]),
        {
          contentType: 'image/jpeg',
          customMetadata: { choreId: 'own-chore', uploaderUid: 'child-b' },
        }
      )
    );
  });
});
