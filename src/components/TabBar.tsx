import React from 'react';
import { StyleSheet, View } from 'react-native';
import { NavBtn } from './NavBtn';
import { AppTab, TabItem } from '../navigation/tabs';
import { colors } from '../theme';

interface TabBarProps {
  tabs: TabItem[];
  activeTab: AppTab;
  badges?: Partial<Record<AppTab, number>>;
  onChange: (tab: AppTab) => void;
}

export const TabBar: React.FC<TabBarProps> = ({ tabs, activeTab, badges, onChange }) => (
  <View style={styles.navBar}>
    {tabs.map((item) => (
      <NavBtn
        key={item.tab}
        label={item.label}
        icon={item.icon}
        badge={badges?.[item.tab]}
        active={activeTab === item.tab}
        onPress={() => onChange(item.tab)}
      />
    ))}
  </View>
);

const styles = StyleSheet.create({
  navBar: {
    flexDirection: 'row',
    height: 72,
    marginHorizontal: 12,
    marginBottom: 12,
    paddingHorizontal: 6,
    backgroundColor: colors.surface,
    borderRadius: 24,
    shadowColor: colors.ink,
    shadowOpacity: 0.1,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
    elevation: 8,
  },
});
