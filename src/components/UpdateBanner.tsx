import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, AppState, Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Updates from 'expo-updates';
import { colors, fonts, radii } from '../theme';

const LAST_RUN_UPDATE_KEY = 'chore-app:last-run-update-id';
const RESUME_CHECK_INTERVAL_MS = 15 * 60 * 1000;

/**
 * Shows a card when a new version has been downloaded, so people can restart
 * into it when convenient, and a short "updated" note after it is applied.
 * Nothing restarts the app on its own; an unapplied update still loads on the
 * next cold start.
 */
export const UpdateBanner: React.FC = () => {
  const { isUpdatePending, isDownloading, currentlyRunning } = Updates.useUpdates();
  const [restarting, setRestarting] = useState(false);
  const [justUpdated, setJustUpdated] = useState(false);
  const lastCheckRef = useRef(0);
  const enabled = Platform.OS !== 'web' && Updates.isEnabled && !__DEV__;

  // Check again whenever the app comes back to the foreground, not just at launch.
  useEffect(() => {
    if (!enabled) return undefined;
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      const now = Date.now();
      if (now - lastCheckRef.current < RESUME_CHECK_INTERVAL_MS) return;
      lastCheckRef.current = now;
      Updates.checkForUpdateAsync()
        .then((result) => (result.isAvailable ? Updates.fetchUpdateAsync() : null))
        .catch((error) => console.warn('[updates] resume check failed', error));
    });
    return () => subscription.remove();
  }, [enabled]);

  // After an over-the-air update is applied, say so once.
  useEffect(() => {
    if (!enabled || !currentlyRunning.updateId || currentlyRunning.isEmbeddedLaunch) return;
    const runningId = currentlyRunning.updateId;
    AsyncStorage.getItem(LAST_RUN_UPDATE_KEY)
      .then((previousId) => {
        if (previousId && previousId !== runningId) setJustUpdated(true);
        return AsyncStorage.setItem(LAST_RUN_UPDATE_KEY, runningId);
      })
      .catch((error) => console.warn('[updates] could not record running update', error));
  }, [enabled, currentlyRunning.updateId, currentlyRunning.isEmbeddedLaunch]);

  useEffect(() => {
    if (!justUpdated) return undefined;
    const timer = setTimeout(() => setJustUpdated(false), 6000);
    return () => clearTimeout(timer);
  }, [justUpdated]);

  if (!enabled) return null;

  if (isUpdatePending) {
    return (
      <View style={styles.card} accessibilityLiveRegion="polite">
        <View style={styles.icon}>
          <Ionicons name="sparkles" size={20} color={colors.white} />
        </View>
        <View style={styles.copy}>
          <Text style={styles.title}>A new version is ready</Text>
          <Text style={styles.text}>Restart to get the latest changes.</Text>
        </View>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Restart to update"
          style={styles.button}
          disabled={restarting}
          onPress={() => {
            setRestarting(true);
            Updates.reloadAsync().catch((error) => {
              console.error('[updates] reload failed', error);
              setRestarting(false);
            });
          }}
        >
          {restarting ? (
            <ActivityIndicator color={colors.primaryDark} size="small" />
          ) : (
            <Text style={styles.buttonText}>Restart</Text>
          )}
        </TouchableOpacity>
      </View>
    );
  }

  if (isDownloading) {
    return (
      <View style={[styles.card, styles.quiet]}>
        <ActivityIndicator color={colors.primary} size="small" />
        <Text style={[styles.text, styles.quietText]}>Downloading an update…</Text>
      </View>
    );
  }

  if (justUpdated) {
    return (
      <TouchableOpacity
        accessibilityRole="button"
        accessibilityLabel="App updated. Dismiss"
        style={[styles.card, styles.done]}
        onPress={() => setJustUpdated(false)}
      >
        <Ionicons name="checkmark-circle" size={22} color={colors.done} />
        <Text style={[styles.title, styles.doneText]}>Updated to the latest version</Text>
      </TouchableOpacity>
    );
  }

  return null;
};

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginHorizontal: 12,
    marginTop: 8,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: radii.md,
    backgroundColor: colors.primary,
  },
  icon: {
    width: 36,
    height: 36,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.2)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  copy: { flex: 1 },
  title: { fontFamily: fonts.bodyHeavy, fontSize: 15, color: colors.white },
  text: { fontFamily: fonts.bodyBold, fontSize: 13, color: 'rgba(255,255,255,0.92)' },
  button: {
    minWidth: 84,
    height: 40,
    borderRadius: 12,
    backgroundColor: colors.white,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  buttonText: { fontFamily: fonts.displayBold, fontSize: 15, color: colors.primaryDark },
  quiet: { backgroundColor: colors.primarySoft, paddingVertical: 8 },
  quietText: { color: colors.primaryDark },
  done: { backgroundColor: colors.doneSoft },
  doneText: { color: colors.done },
});
