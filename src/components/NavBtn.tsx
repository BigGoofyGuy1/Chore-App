import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, fonts } from '../theme';

export type NavIcon = 'home' | 'calendar' | 'list' | 'gift' | 'people' | 'checkmark-done' | 'add-circle';

interface NavBtnProps {
  label: string;
  icon: NavIcon;
  active: boolean;
  badge?: number;
  onPress: () => void;
}

export const NavBtn: React.FC<NavBtnProps> = ({ label, icon, active, badge, onPress }) => {
  const iconName = (active ? icon : `${icon}-outline`) as React.ComponentProps<typeof Ionicons>['name'];
  const showBadge = typeof badge === 'number' && badge > 0;

  return (
    <TouchableOpacity
      style={styles.navBtn}
      onPress={onPress}
      accessibilityRole="tab"
      accessibilityState={{ selected: active }}
      accessibilityLabel={showBadge ? `${label}, ${badge} waiting` : label}
    >
      <View style={[styles.iconWrap, active && styles.iconWrapActive]}>
        <Ionicons name={iconName} size={22} color={active ? colors.primaryDark : colors.inkMuted} />
        {showBadge ? (
          <View style={styles.badge}>
            <Text style={styles.badgeText}>{badge > 99 ? '99+' : badge}</Text>
          </View>
        ) : null}
      </View>
      <Text style={[styles.navLabel, active && styles.navLabelActive]}>{label}</Text>
    </TouchableOpacity>
  );
};

const styles = StyleSheet.create({
  navBtn: { flex: 1, alignItems: 'center', justifyContent: 'center', minHeight: 44 },
  iconWrap: { paddingHorizontal: 14, paddingVertical: 4, borderRadius: 12, marginBottom: 2 },
  iconWrapActive: { backgroundColor: colors.primarySoft },
  navLabel: { fontSize: 12, color: colors.inkMuted, fontFamily: fonts.bodyBold },
  navLabelActive: { color: colors.primaryDark, fontFamily: fonts.bodyHeavy },
  badge: {
    position: 'absolute',
    top: -4,
    right: 4,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 4,
    backgroundColor: colors.streakDark,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { color: colors.white, fontSize: 11, fontFamily: fonts.bodyHeavy },
});
