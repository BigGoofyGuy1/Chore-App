import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, AppState, Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { Profile } from '../types';
import {
  getNotificationAccessState,
  openNotificationSettingsAsync,
  syncPrivatePushToken,
} from '../utils/notifications';
import { AppTab, tabForNotification } from '../navigation/tabs';

// Without a notification handler, Expo drops foreground notifications by default.
if (Platform.OS !== 'web') {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    }),
  });
}

export type NotificationIssue = 'permission' | 'registration' | null;

/**
 * Keeps this phone's push token registered for the signed-in member, opens the
 * right tab when a notification is tapped, and reports when notifications are
 * off or couldn't connect. `syncVersion` goes up each time access is confirmed,
 * so local reminders can be rescheduled.
 */
export function useNotificationRegistration(profile: Profile | null, onOpenTab: (tab: AppTab) => void) {
  const [issue, setIssue] = useState<NotificationIssue>(null);
  const [syncVersion, setSyncVersion] = useState(0);
  const activeProfileRef = useRef<Profile | null>(null);
  const pushTokenSyncRef = useRef<string | null>(null);
  const syncPromiseRef = useRef<{ uid: string; promise: Promise<string | null> } | null>(null);
  const tokenRefreshLastStartedAtRef = useRef(0);
  const onOpenTabRef = useRef(onOpenTab);
  useEffect(() => {
    onOpenTabRef.current = onOpenTab;
  }, [onOpenTab]);

  const syncRegistration = useCallback(async (
    currentProfile: Profile,
    requestPermission = true,
    devicePushToken?: Notifications.DevicePushToken
  ) => {
    if (Platform.OS === 'web') return null;
    if (syncPromiseRef.current?.uid === currentProfile.uid) {
      return syncPromiseRef.current.promise;
    }

    const syncPromise = (async () => {
      try {
        try {
          const pushToken = await syncPrivatePushToken(currentProfile, requestPermission, devicePushToken);
          const access = await getNotificationAccessState();
          if (activeProfileRef.current?.uid === currentProfile.uid) {
            setIssue(access.granted && pushToken ? null : access.granted ? 'registration' : 'permission');
            if (access.granted) setSyncVersion((version) => version + 1);
          }
          return pushToken;
        } catch (error) {
          const access = await getNotificationAccessState().catch(() => null);
          if (activeProfileRef.current?.uid === currentProfile.uid) {
            setIssue(access && !access.granted ? 'permission' : 'registration');
            if (access?.granted) setSyncVersion((version) => version + 1);
          }
          throw error;
        }
      } finally {
        if (syncPromiseRef.current?.uid === currentProfile.uid) {
          syncPromiseRef.current = null;
        }
      }
    })();

    syncPromiseRef.current = { uid: currentProfile.uid, promise: syncPromise };
    return syncPromise;
  }, []);

  useEffect(() => {
    if (Platform.OS === 'web') return;
    const routeNotificationResponse = (response: Notifications.NotificationResponse) => {
      const data = response.notification.request.content.data;
      const type = typeof data?.type === 'string' ? data.type : 'unknown';
      console.info('[notifications] notification opened', { type });
      onOpenTabRef.current(tabForNotification(type));
    };

    const receivedSubscription = Notifications.addNotificationReceivedListener((notification) => {
      const type = notification.request.content.data?.type;
      console.info('[notifications] notification received', {
        type: typeof type === 'string' ? type : 'unknown',
      });
    });
    const responseSubscription = Notifications.addNotificationResponseReceivedListener(
      routeNotificationResponse
    );
    const tokenSubscription = Notifications.addPushTokenListener((devicePushToken) => {
      const currentProfile = activeProfileRef.current;
      if (!currentProfile) return;
      const now = Date.now();
      if (now - tokenRefreshLastStartedAtRef.current < 30_000) return;
      tokenRefreshLastStartedAtRef.current = now;
      console.info('[notifications] native push token changed; refreshing Expo token');
      syncRegistration(currentProfile, false, devicePushToken).catch((error) => {
        console.error('[notifications] token refresh failed', error);
      });
    });

    Notifications.getLastNotificationResponseAsync()
      .then((response) => {
        if (response) routeNotificationResponse(response);
      })
      .catch((error) => console.error('[notifications] initial response read failed', error));

    return () => {
      receivedSubscription.remove();
      responseSubscription.remove();
      tokenSubscription.remove();
    };
  }, [syncRegistration]);

  useEffect(() => {
    activeProfileRef.current = profile;
    if (!profile) {
      setIssue(null);
      pushTokenSyncRef.current = null;
    }
  }, [profile]);

  // Register once per signed-in member.
  useEffect(() => {
    if (!profile || pushTokenSyncRef.current === profile.uid) return;
    pushTokenSyncRef.current = profile.uid;
    syncRegistration(profile).catch((error) => {
      pushTokenSyncRef.current = null;
      console.error('[notifications] initial token sync failed', error);
    });
  }, [profile, syncRegistration]);

  // Re-check when the app comes back, without asking for permission again.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState) => {
      if (nextState !== 'active') return;
      const currentProfile = activeProfileRef.current;
      if (!currentProfile) return;
      console.info('[notifications] app resumed; rechecking registration');
      syncRegistration(currentProfile, false).catch((error) => {
        console.error('[notifications] resume token sync failed', error);
      });
    });

    return () => subscription.remove();
  }, [syncRegistration]);

  /** The banner button: open settings when permission is off, otherwise retry. */
  const fixIssue = useCallback(() => {
    if (issue === 'permission') {
      openNotificationSettingsAsync().catch((error) => {
        console.error('[notifications] settings open failed', error);
        Alert.alert('Unable to Open Settings', 'Open Android Settings and enable Chore App notifications.');
      });
      return;
    }
    const currentProfile = activeProfileRef.current;
    if (!currentProfile) return;
    syncRegistration(currentProfile).catch((error) => {
      console.error('[notifications] manual retry failed', error);
      Alert.alert('Notifications Still Offline', 'Check your connection and try again.');
    });
  }, [issue, syncRegistration]);

  return { issue, syncVersion, fixIssue };
}
