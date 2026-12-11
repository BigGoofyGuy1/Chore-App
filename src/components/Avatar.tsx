import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { colors, fonts, memberColor, memberInitial } from '../theme';

interface AvatarProps {
  uid?: string | null;
  name?: string | null;
  size?: number;
}

export const Avatar: React.FC<AvatarProps> = ({ uid, name, size = 40 }) => (
  <View
    accessibilityElementsHidden
    importantForAccessibility="no-hide-descendants"
    style={[
      styles.circle,
      { width: size, height: size, borderRadius: size / 2, backgroundColor: memberColor(uid || name) },
    ]}
  >
    <Text style={[styles.initial, { fontSize: Math.round(size * 0.45) }]}>{memberInitial(name)}</Text>
  </View>
);

const styles = StyleSheet.create({
  circle: { alignItems: 'center', justifyContent: 'center' },
  initial: { color: colors.white, fontFamily: fonts.displayBold },
});
