import React from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import Constants from 'expo-constants';
import * as Updates from 'expo-updates';
import { colors, fonts } from '../theme';

/** Builds the version line, e.g. "Version 1.1.4 (6)" and "Update 215308cd · Dec 11 · production". */
export function getAppVersionLines() {
  const config = Constants.expoConfig;
  const version = config?.version || 'unknown';
  const build = Platform.OS === 'android' ? config?.android?.versionCode : config?.ios?.buildNumber;
  const versionLine = `Version ${version}${build ? ` (${build})` : ''}`;

  let updateLine = 'Built-in version';
  if (Platform.OS === 'web') {
    updateLine = 'Web portal';
  } else if (Updates.updateId && !Updates.isEmbeddedLaunch) {
    const date = Updates.createdAt
      ? Updates.createdAt.toLocaleDateString([], { month: 'short', day: 'numeric' })
      : null;
    updateLine = ['Update ' + Updates.updateId.slice(0, 8), date, Updates.channel].filter(Boolean).join(' · ');
  } else if (Updates.channel) {
    updateLine = `Built-in version · ${Updates.channel}`;
  }

  return { versionLine, updateLine };
}

export const AppVersionInfo: React.FC = () => {
  const { versionLine, updateLine } = getAppVersionLines();
  return (
    <View style={styles.wrap} accessible accessibilityLabel={`${versionLine}. ${updateLine}`}>
      <Text style={styles.version}>Chore App · {versionLine}</Text>
      <Text style={styles.update}>{updateLine}</Text>
    </View>
  );
};

const styles = StyleSheet.create({
  wrap: { alignItems: 'center', marginTop: 24, marginBottom: 8 },
  version: { fontFamily: fonts.bodyBold, fontSize: 13, color: colors.inkMuted },
  update: { fontFamily: fonts.bodyBold, fontSize: 12, color: colors.inkMuted, marginTop: 2 },
});
