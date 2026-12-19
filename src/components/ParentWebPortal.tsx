import React, { ReactNode, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, TouchableOpacity, useWindowDimensions, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';

import { Chore, Profile } from '../types';
import { toDate } from '../utils/date';
import { AppTab } from '../navigation/tabs';

type PortalTab = Exclude<AppTab, 'Today' | 'Week'>;

interface ParentWebPortalProps {
  activeTab: AppTab;
  chores: Chore[];
  children: ReactNode;
  familyMembers: Profile[];
  onSignOut: () => void;
  onTabChange: (tab: PortalTab) => void;
  profile: Profile;
}

type PortalNavItem = {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  tab: PortalTab;
};

const NAV_ITEMS: PortalNavItem[] = [
  { tab: 'Review', label: 'Review', icon: 'checkmark-circle-outline' },
  { tab: 'Assign', label: 'Assign chores', icon: 'add-circle-outline' },
  { tab: 'Planner', label: 'Planner', icon: 'calendar-outline' },
  { tab: 'Store', label: 'Rewards', icon: 'gift-outline' },
  { tab: 'Family', label: 'Family', icon: 'people-outline' },
  { tab: 'Settings', label: 'Settings', icon: 'settings-outline' },
];

const TAB_TITLES: Record<PortalTab, string> = {
  Review: 'Family overview',
  Assign: 'Assign a chore',
  Planner: 'Family planner',
  Store: 'Rewards store',
  Family: 'Family members',
  Settings: 'Parent settings',
};

const formatToday = () =>
  new Intl.DateTimeFormat(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  }).format(new Date());

const isOverdue = (chore: Chore, nowMs: number) => {
  if (['approved', 'submitted'].includes(chore.status)) return false;
  const dueAt = toDate(chore.dueAt);
  return !!dueAt && dueAt.getTime() < nowMs;
};

export const ParentWebPortal: React.FC<ParentWebPortalProps> = ({
  activeTab,
  chores,
  children,
  familyMembers,
  onSignOut,
  onTabChange,
  profile,
}) => {
  const { width } = useWindowDimensions();
  const [mountedAtMs] = useState(Date.now);
  const compact = width < 900;
  const activePortalTab = NAV_ITEMS.some((item) => item.tab === activeTab)
    ? (activeTab as PortalTab)
    : 'Review';
  const firstName = profile.displayName.trim().split(/\s+/)[0] || 'there';
  const familyChildren = familyMembers.filter((member) => member.role === 'child');
  const submittedCount = chores.filter((chore) => chore.status === 'submitted').length;
  const overdueCount = useMemo(() => {
    return chores.filter((chore) => isOverdue(chore, mountedAtMs)).length;
  }, [chores, mountedAtMs]);

  const renderNavItem = (item: PortalNavItem, horizontal = false) => {
    const active = item.tab === activePortalTab;
    const badge = item.tab === 'Review' && submittedCount > 0 ? submittedCount : null;

    return (
      <TouchableOpacity
        key={item.tab}
        accessibilityRole="button"
        accessibilityState={{ selected: active }}
        accessibilityLabel={`${item.label}${badge ? `, ${badge} awaiting review` : ''}`}
        onPress={() => onTabChange(item.tab)}
        style={[horizontal ? styles.compactNavItem : styles.navItem, active && styles.navItemActive]}
      >
        <Ionicons name={item.icon} size={20} color={active ? '#FFFFFF' : '#64748B'} />
        <Text style={[styles.navLabel, active && styles.navLabelActive]}>{item.label}</Text>
        {!!badge && (
          <View style={[styles.navBadge, active && styles.navBadgeActive]}>
            <Text style={[styles.navBadgeText, active && styles.navBadgeTextActive]}>{badge}</Text>
          </View>
        )}
      </TouchableOpacity>
    );
  };

  const header = (
    <View style={[styles.header, compact && styles.compactHeader]}>
      <View style={styles.headerCopy}>
        <Text style={styles.eyebrow}>{formatToday()}</Text>
        <Text style={styles.headerTitle}>{TAB_TITLES[activePortalTab]}</Text>
        <Text style={styles.headerSubtitle}>Welcome back, {firstName}. Here&apos;s how the family is doing.</Text>
      </View>
      <View style={styles.headerActions}>
        <View style={styles.familyCodePill}>
          <Text style={styles.familyCodeLabel}>FAMILY</Text>
          <Text selectable style={styles.familyCodeValue}>{profile.familyCode}</Text>
        </View>
        {activePortalTab !== 'Assign' && (
          <TouchableOpacity accessibilityRole="button" style={styles.primaryAction} onPress={() => onTabChange('Assign')}>
            <Ionicons name="add" size={20} color="#FFFFFF" />
            <Text style={styles.primaryActionText}>Assign chore</Text>
          </TouchableOpacity>
        )}
      </View>
    </View>
  );

  if (compact) {
    return (
      <View style={styles.compactPortal}>
        <View style={styles.compactBrandRow}>
          <View style={styles.brandRow}>
            <View style={styles.brandMark}>
              <Ionicons name="checkmark" size={20} color="#FFFFFF" />
            </View>
            <View>
              <Text style={styles.brandName}>Chore App</Text>
              <Text style={styles.brandCaption}>Parent portal</Text>
            </View>
          </View>
          <TouchableOpacity accessibilityRole="button" onPress={onSignOut} style={styles.compactSignOut}>
            <Ionicons name="log-out-outline" size={19} color="#475569" />
            <Text style={styles.compactSignOutText}>Sign out</Text>
          </TouchableOpacity>
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.compactNav} contentContainerStyle={styles.compactNavContent}>
          {NAV_ITEMS.map((item) => renderNavItem(item, true))}
        </ScrollView>
        {header}
        <View style={styles.pageContent}>{children}</View>
      </View>
    );
  }

  return (
    <View style={styles.portal}>
      <View style={styles.sidebar}>
        <View style={styles.brandRow}>
          <View style={styles.brandMark}>
            <Ionicons name="checkmark" size={22} color="#FFFFFF" />
          </View>
          <View>
            <Text style={styles.brandName}>Chore App</Text>
            <Text style={styles.brandCaption}>Parent portal</Text>
          </View>
        </View>

        <View style={styles.familySummary}>
          <Text style={styles.familySummaryLabel}>YOUR HOUSEHOLD</Text>
          <Text style={styles.familySummaryValue}>
            {familyChildren.length} {familyChildren.length === 1 ? 'child' : 'children'}
          </Text>
          <View style={styles.familySummaryMeta}>
            <Text style={styles.familySummaryMetaText}>{submittedCount} to review</Text>
            <View style={styles.metaDot} />
            <Text style={[styles.familySummaryMetaText, overdueCount > 0 && styles.overdueText]}>
              {overdueCount} overdue
            </Text>
          </View>
        </View>

        <View style={styles.navList}>
          {NAV_ITEMS.map((item) => renderNavItem(item))}
        </View>

        <View style={styles.accountCard}>
          <View style={styles.avatar}>
            <Text style={styles.avatarText}>{profile.displayName.trim().charAt(0).toUpperCase() || 'P'}</Text>
          </View>
          <View style={styles.accountCopy}>
            <Text numberOfLines={1} style={styles.accountName}>{profile.displayName}</Text>
            <Text style={styles.accountRole}>Parent account</Text>
          </View>
          <TouchableOpacity accessibilityLabel="Sign out" accessibilityRole="button" onPress={onSignOut} style={styles.signOutIcon}>
            <Ionicons name="log-out-outline" size={21} color="#64748B" />
          </TouchableOpacity>
        </View>
      </View>

      <View style={styles.main}>
        {header}
        <View style={styles.pageContent}>
          <View style={styles.pageContentInner}>{children}</View>
        </View>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  portal: { flex: 1, flexDirection: 'row', backgroundColor: '#F5F7FB' },
  compactPortal: { flex: 1, backgroundColor: '#F5F7FB' },
  sidebar: {
    width: 268,
    backgroundColor: '#FFFFFF',
    borderRightWidth: 1,
    borderRightColor: '#E2E8F0',
    paddingHorizontal: 20,
    paddingTop: 28,
    paddingBottom: 20,
  },
  brandRow: { flexDirection: 'row', alignItems: 'center' },
  brandMark: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#2563EB',
    marginRight: 11,
  },
  brandName: { color: '#0F172A', fontSize: 17, fontWeight: '800', letterSpacing: -0.3 },
  brandCaption: { color: '#94A3B8', fontSize: 11, fontWeight: '600', marginTop: 1 },
  familySummary: {
    backgroundColor: '#F8FAFC',
    borderColor: '#E2E8F0',
    borderRadius: 14,
    borderWidth: 1,
    marginTop: 30,
    padding: 14,
  },
  familySummaryLabel: { color: '#94A3B8', fontSize: 10, fontWeight: '800', letterSpacing: 0.8 },
  familySummaryValue: { color: '#0F172A', fontSize: 18, fontWeight: '800', marginTop: 7 },
  familySummaryMeta: { flexDirection: 'row', alignItems: 'center', marginTop: 5 },
  familySummaryMetaText: { color: '#64748B', fontSize: 11, fontWeight: '600' },
  overdueText: { color: '#DC2626' },
  metaDot: { width: 3, height: 3, borderRadius: 2, backgroundColor: '#CBD5E1', marginHorizontal: 7 },
  navList: { flex: 1, marginTop: 24 },
  navItem: {
    minHeight: 46,
    borderRadius: 11,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 13,
    marginBottom: 5,
  },
  navItemActive: { backgroundColor: '#2563EB' },
  navLabel: { flex: 1, color: '#475569', fontSize: 14, fontWeight: '700', marginLeft: 11 },
  navLabelActive: { color: '#FFFFFF' },
  navBadge: {
    minWidth: 24,
    height: 22,
    borderRadius: 11,
    paddingHorizontal: 7,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#DBEAFE',
  },
  navBadgeActive: { backgroundColor: '#FFFFFF' },
  navBadgeText: { color: '#1D4ED8', fontSize: 11, fontWeight: '800' },
  navBadgeTextActive: { color: '#1D4ED8' },
  accountCard: {
    minHeight: 60,
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    flexDirection: 'row',
    alignItems: 'center',
    paddingTop: 18,
  },
  avatar: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: '#E0E7FF' },
  avatarText: { color: '#3730A3', fontSize: 14, fontWeight: '800' },
  accountCopy: { flex: 1, marginLeft: 10 },
  accountName: { color: '#0F172A', fontSize: 13, fontWeight: '700' },
  accountRole: { color: '#94A3B8', fontSize: 11, marginTop: 2 },
  signOutIcon: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center', borderRadius: 9 },
  main: { flex: 1, minWidth: 0 },
  header: {
    minHeight: 128,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    paddingHorizontal: 36,
    paddingVertical: 23,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  compactHeader: { minHeight: 0, paddingHorizontal: 20, paddingVertical: 20, alignItems: 'flex-start', flexWrap: 'wrap' },
  headerCopy: { flex: 1, minWidth: 240 },
  eyebrow: { color: '#64748B', fontSize: 11, fontWeight: '700', letterSpacing: 0.4, textTransform: 'uppercase' },
  headerTitle: { color: '#0F172A', fontSize: 26, fontWeight: '800', letterSpacing: -0.7, marginTop: 5 },
  headerSubtitle: { color: '#64748B', fontSize: 13, marginTop: 5 },
  headerActions: { flexDirection: 'row', alignItems: 'center', marginLeft: 24 },
  familyCodePill: {
    minHeight: 42,
    borderColor: '#E2E8F0',
    borderRadius: 11,
    borderWidth: 1,
    justifyContent: 'center',
    paddingHorizontal: 13,
  },
  familyCodeLabel: { color: '#94A3B8', fontSize: 8, fontWeight: '800', letterSpacing: 0.7 },
  familyCodeValue: { color: '#334155', fontSize: 12, fontWeight: '800', letterSpacing: 1, marginTop: 2 },
  primaryAction: {
    height: 42,
    borderRadius: 11,
    backgroundColor: '#2563EB',
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    marginLeft: 10,
  },
  primaryActionText: { color: '#FFFFFF', fontSize: 13, fontWeight: '800', marginLeft: 6 },
  pageContent: { flex: 1, backgroundColor: '#F5F7FB' },
  pageContentInner: { flex: 1, width: '100%', maxWidth: 1180, alignSelf: 'center' },
  compactBrandRow: {
    minHeight: 68,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
  },
  compactSignOut: { flexDirection: 'row', alignItems: 'center', padding: 8 },
  compactSignOutText: { color: '#475569', fontSize: 12, fontWeight: '700', marginLeft: 5 },
  compactNav: { flexGrow: 0, backgroundColor: '#FFFFFF', borderBottomWidth: 1, borderBottomColor: '#E2E8F0' },
  compactNavContent: { paddingHorizontal: 12, paddingVertical: 9 },
  compactNavItem: {
    minHeight: 40,
    borderRadius: 10,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    marginRight: 6,
  },
});
