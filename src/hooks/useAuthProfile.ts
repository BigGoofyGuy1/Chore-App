import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert } from 'react-native';
import { collection, doc, getDoc } from '@react-native-firebase/firestore';
import { onAuthStateChanged, signOut } from '@react-native-firebase/auth';
import type { User } from '@react-native-firebase/auth';
import { auth, db } from '../firebase';
import { Profile } from '../types';
import { clearChoreReminders } from '../utils/choreReminders';
import { clearPrivatePushToken } from '../utils/notifications';
import { repairMyMembership } from '../utils/callableFunctions';
import { snapshotExists } from '../utils/firestoreSnapshot';
import { useMembershipWatch } from './useMembershipWatch';

type Callbacks = {
  /** A member's profile finished loading (sign-in, retry or setup). */
  onProfileReady: (profile: Profile) => void;
  /** The profile is going away (sign-out or removal); close anything open. */
  onProfileCleared: () => void;
};

/**
 * Sign-in state and the signed-in member's family profile: loading it,
 * repairing an old-style role, retrying, email verification refresh, signing
 * out, and signing out automatically if a parent removes this member.
 */
export function useAuthProfile({ onProfileReady, onProfileCleared }: Callbacks) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loadingProfile, setLoadingProfile] = useState(true);
  const [profileLoadError, setProfileLoadError] = useState<string | null>(null);
  const signOutRequestedRef = useRef(false);
  const callbacksRef = useRef({ onProfileReady, onProfileCleared });
  useEffect(() => {
    callbacksRef.current = { onProfileReady, onProfileCleared };
  }, [onProfileReady, onProfileCleared]);

  const loadSignedInProfile = useCallback(async (u: User) => {
    setUser(u);
    setProfile(null);
    setProfileLoadError(null);

    if (!u.isAnonymous && !u.emailVerified) return;
    if (signOutRequestedRef.current) return;

    const snap = await getDoc(doc(collection(db, 'members'), u.uid));
    if (!snapshotExists(snap)) return;

    let p = { uid: u.uid, ...(snap.data() as Omit<Profile, 'uid'>) } as Profile;
    const rawRole = typeof p.role === 'string' ? p.role.trim() : '';
    const normalizedRole = rawRole.toLowerCase();
    if ((normalizedRole !== 'parent' && normalizedRole !== 'child') || rawRole !== normalizedRole) {
      const repaired = await repairMyMembership();
      p = { ...repaired, uid: u.uid } as Profile;
    }
    setProfile(p);
    callbacksRef.current.onProfileReady(p);
  }, []);

  useEffect(() => {
    return onAuthStateChanged(auth, async (u) => {
      setLoadingProfile(true);

      if (!u) {
        clearChoreReminders().catch((error) => {
          console.error('[notifications] reminder cleanup failed', error);
        });
        setUser(null);
        setProfile(null);
        setProfileLoadError(null);
        signOutRequestedRef.current = false;
        setLoadingProfile(false);
        return;
      }

      try {
        await loadSignedInProfile(u);
      } catch (e) {
        console.error('Failed to load signed-in profile', e);
        setProfileLoadError(e instanceof Error ? e.message : 'Unable to load your family profile.');
      } finally {
        signOutRequestedRef.current = false;
        setLoadingProfile(false);
      }
    });
  }, [loadSignedInProfile]);

  // A parent can remove this member from the family. When the server deletes
  // our profile, sign this phone out instead of leaving it on a broken screen.
  useMembershipWatch(profile?.uid, () => {
    if (signOutRequestedRef.current) return;
    signOutRequestedRef.current = true;
    callbacksRef.current.onProfileCleared();
    setProfile(null);
    clearChoreReminders().catch(() => undefined);
    signOut(auth)
      .catch((error) => console.warn('Sign-out after removal failed', error))
      .finally(() => {
        Alert.alert(
          'Removed From Family',
          'A parent removed this account from the family. Ask them for a new invite to join again.'
        );
      });
  });

  const saveProfile = (p: Profile) => {
    setProfile(p);
    setProfileLoadError(null);
    callbacksRef.current.onProfileReady(p);
  };

  const performSignOut = async () => {
    const previousProfile = profile;
    try {
      signOutRequestedRef.current = true;
      setLoadingProfile(true);
      callbacksRef.current.onProfileCleared();
      setProfile(null);
      if (previousProfile?.uid) {
        await clearPrivatePushToken(previousProfile.uid);
      }
      await signOut(auth);
      Alert.alert('Signed Out');
    } catch (e: unknown) {
      signOutRequestedRef.current = false;
      setProfile(previousProfile);
      setLoadingProfile(false);
      const message = e instanceof Error ? e.message : 'Unable to sign out right now.';
      Alert.alert('Error Signing Out', message);
    }
  };

  const handleSignOut = async () => {
    if (auth.currentUser?.isAnonymous) {
      Alert.alert(
        'Remove Child From This Phone?',
        'This child account has no password. Signing out disconnects it permanently; a parent must create a new invite to reconnect the app.',
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Remove', style: 'destructive', onPress: () => void performSignOut() },
        ]
      );
      return;
    }

    await performSignOut();
  };

  const refreshVerification = async () => {
    const currentUser = auth.currentUser;
    if (!currentUser) return;

    setLoadingProfile(true);
    try {
      await currentUser.reload();
      const refreshedUser = auth.currentUser;

      if (!refreshedUser) {
        setUser(null);
        setProfile(null);
        return;
      }

      await loadSignedInProfile(refreshedUser);

      if (!refreshedUser.emailVerified) {
        Alert.alert('Not Verified Yet', 'Open the link in your inbox, then try again.');
      }
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Unable to refresh verification status.';
      if (auth.currentUser?.emailVerified) {
        setProfileLoadError(message);
      }
      Alert.alert('Refresh Failed', message);
    } finally {
      setLoadingProfile(false);
    }
  };

  const retryProfile = async () => {
    const currentUser = auth.currentUser;
    if (!currentUser) return;

    setLoadingProfile(true);
    setProfileLoadError(null);
    try {
      await loadSignedInProfile(currentUser);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Unable to load your family profile.';
      console.error('Profile retry failed', error);
      setProfileLoadError(message);
    } finally {
      setLoadingProfile(false);
    }
  };

  return {
    user,
    profile,
    loadingProfile,
    profileLoadError,
    saveProfile,
    handleSignOut,
    refreshVerification,
    retryProfile,
  };
}
