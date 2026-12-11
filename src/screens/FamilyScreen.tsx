import React from 'react';
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Profile } from '../types';
import { AppVersionInfo } from '../components/AppVersionInfo';
import { Avatar } from '../components/Avatar';
import { cardShadow, colors, fonts, radii, text } from '../theme';

const roleLabel = (role: string | null | undefined) => {
  const value = typeof role === 'string' ? role.trim() : '';
  return value ? value.charAt(0).toUpperCase() + value.slice(1).toLowerCase() : 'Member';
};

interface FamilyScreenProps {
  profile: Profile;
  familyMembers: Profile[];
  onSignOut: () => void;
  onOpenSettings?: () => void;
}

export const FamilyScreen: React.FC<FamilyScreenProps> = ({
  profile,
  familyMembers,
  onSignOut,
  onOpenSettings,
}) => {
  const normalizedRole = typeof profile.role === 'string' ? profile.role.trim().toLowerCase() : '';
  const isParent = normalizedRole === 'parent';
  const listedMembers = familyMembers.filter((member) => member.displayName?.trim());
  const validMembers = listedMembers.some((member) => member.uid === profile.uid) || !profile.displayName?.trim()
    ? listedMembers
    : [profile, ...listedMembers];

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <View style={styles.header}>
        <View style={styles.headerCopy}>
          <Text style={styles.eyebrow}>FAMILY HUB</Text>
          <Text style={styles.title}>Your family</Text>
        </View>
        {isParent && onOpenSettings ? (
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel="Open parent settings"
            style={styles.settingsButton}
            onPress={onOpenSettings}
          >
            <Ionicons name="settings-sharp" size={22} color={colors.primaryDark} />
          </TouchableOpacity>
        ) : null}
      </View>

      <Text style={styles.sectionTitle}>Balances</Text>
      {validMembers.length ? (
        validMembers.map((c) => {
          const isMe = c.uid === profile.uid;
          return (
            <View
              key={c.uid}
              style={styles.memberCard}
              accessible
              accessibilityLabel={`${c.displayName}, ${c.role}, ${c.points || 0} points`}
            >
              <Avatar uid={c.uid} name={c.displayName} size={46} />
              <View style={styles.memberCopy}>
                <Text style={styles.childName}>
                  {c.displayName}
                  {isMe ? <Text style={styles.meTag}>  (you)</Text> : null}
                </Text>
                <Text style={styles.roleText}>{roleLabel(c.role)}</Text>
              </View>
              <View style={styles.pointsPill}>
                <Ionicons name="star" size={14} color={colors.points} />
                <Text style={styles.points}>{c.points || 0}</Text>
              </View>
            </View>
          );
        })
      ) : (
        <Text style={styles.emptyText}>No family members are available yet.</Text>
      )}

      <TouchableOpacity accessibilityRole="button" style={styles.signOutButton} onPress={onSignOut}>
        <Ionicons name="log-out-outline" size={20} color={colors.redo} />
        <Text style={styles.signOutText}>Sign Out</Text>
      </TouchableOpacity>
      <AppVersionInfo />
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.ground },
  content: { paddingHorizontal: 20, paddingTop: 24, paddingBottom: 120 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 18 },
  headerCopy: { flex: 1 },
  eyebrow: text.eyebrow,
  title: text.screenTitle,
  settingsButton: {
    width: 48,
    height: 48,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.primarySoft,
  },
  sectionTitle: { ...text.sectionTitle, marginBottom: 10 },
  memberCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    padding: 12,
    marginBottom: 10,
    ...cardShadow,
  },
  memberCopy: { flex: 1, marginLeft: 12 },
  childName: { fontFamily: fonts.bodyHeavy, fontSize: 17, color: colors.ink },
  meTag: { fontFamily: fonts.bodyBold, fontSize: 14, color: colors.inkMuted },
  roleText: { ...text.meta, marginTop: 1 },
  pointsPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.pointsSofter,
    borderRadius: radii.pill,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  points: { fontFamily: fonts.displayBold, fontSize: 17, color: colors.pointsInk },
  emptyText: { ...text.meta, fontStyle: 'italic' },
  signOutButton: {
    marginTop: 28,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 48,
    paddingHorizontal: 22,
    borderRadius: 16,
    borderWidth: 2,
    borderColor: colors.redoBorder,
    backgroundColor: colors.surface,
  },
  signOutText: { fontFamily: fonts.bodyHeavy, fontSize: 16, color: colors.redo },
});
