import React, { useState } from 'react';
import { ActivityIndicator, Alert, Share, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { createInvite } from '../utils/callableFunctions';
import { cardShadow, colors, fonts, radii, text } from '../theme';
import { errorMessage } from '../utils/errors';

type InviteRole = 'parent' | 'child';

type Invite = {
  code: string;
  role: InviteRole;
  url: string;
};

const buildInviteUrl = (code: string) => `choreapp://join?code=${encodeURIComponent(code)}`;

type InviteCardProps = {
  familyCode: string;
};

export const InviteCard: React.FC<InviteCardProps> = ({ familyCode }) => {
  const [latestInvite, setLatestInvite] = useState<Invite | null>(null);
  const [creatingRole, setCreatingRole] = useState<InviteRole | null>(null);
  const [sharingInvite, setSharingInvite] = useState(false);

  const handleCreateInvite = async (role: InviteRole) => {
    setCreatingRole(role);
    try {
      const result = await createInvite({ role, familyCode });
      const invite = { code: result.code, role, url: buildInviteUrl(result.code) };
      setLatestInvite(invite);
      Alert.alert(
        `${role === 'parent' ? 'Parent' : 'Child'} Invite Ready`,
        `Share ${invite.url} or the fallback code ${invite.code}. It works once and then expires automatically.`
      );
    } catch (error: unknown) {
      console.error('Create invite error:', error);
      const message = errorMessage(error, 'Unable to create an invite right now.');
      Alert.alert('Invite Failed', message);
    } finally {
      setCreatingRole(null);
    }
  };

  const handleShareInvite = async () => {
    if (!latestInvite) return;

    setSharingInvite(true);
    try {
      await Share.share({
        message: `Join my family on Chore App as a ${latestInvite.role}. Open ${latestInvite.url} or enter invite code ${latestInvite.code}.`,
        url: latestInvite.url,
      });
    } catch (error: unknown) {
      const message = errorMessage(error, 'Unable to open the share sheet right now.');
      Alert.alert('Share Failed', message);
    } finally {
      setSharingInvite(false);
    }
  };

  return (
    <View style={styles.card}>
      <View style={styles.titleRow}>
        <View style={styles.titleIcon} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Ionicons name="person-add" size={20} color={colors.done} />
        </View>
        <Text style={styles.title}>Invite someone</Text>
      </View>
      <Text style={styles.helper}>Create a one-time code for the next person joining your family.</Text>

      <View style={styles.actions}>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Create child invite"
          accessibilityState={{ disabled: creatingRole !== null, busy: creatingRole === 'child' }}
          style={[styles.primaryButton, creatingRole !== null && styles.disabledButton]}
          onPress={() => handleCreateInvite('child')}
          disabled={creatingRole !== null}
        >
          {creatingRole === 'child' ? (
            <ActivityIndicator color={colors.white} />
          ) : (
            <Text style={styles.primaryButtonText}>Create Child Invite</Text>
          )}
        </TouchableOpacity>

        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Create parent invite"
          accessibilityState={{ disabled: creatingRole !== null, busy: creatingRole === 'parent' }}
          style={[styles.secondaryButton, creatingRole !== null && styles.disabledButton]}
          onPress={() => handleCreateInvite('parent')}
          disabled={creatingRole !== null}
        >
          {creatingRole === 'parent' ? (
            <ActivityIndicator color={colors.primaryDark} />
          ) : (
            <Text style={styles.secondaryButtonText}>Create Parent Invite</Text>
          )}
        </TouchableOpacity>
      </View>

      {latestInvite ? (
        <View style={styles.inviteBox}>
          <Text style={styles.inviteLabel}>Latest {latestInvite.role} invite</Text>
          <Text selectable style={styles.inviteCode}>{latestInvite.code}</Text>
          <Text selectable style={styles.inviteLink}>{latestInvite.url}</Text>
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel={`Share ${latestInvite.role} invite`}
            accessibilityState={{ disabled: sharingInvite, busy: sharingInvite }}
            style={[styles.secondaryButton, styles.shareButton, sharingInvite && styles.disabledButton]}
            onPress={handleShareInvite}
            disabled={sharingInvite}
          >
            {sharingInvite ? (
              <ActivityIndicator color={colors.primaryDark} />
            ) : (
              <Text style={styles.secondaryButtonText}>Share Invite Link</Text>
            )}
          </TouchableOpacity>
        </View>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    padding: 18,
    marginTop: 16,
    ...cardShadow,
  },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  titleIcon: {
    width: 40,
    height: 40,
    borderRadius: 14,
    backgroundColor: colors.doneSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: text.sectionTitle,
  helper: { ...text.meta, fontSize: 14, lineHeight: 20, marginTop: 8 },
  actions: { gap: 10, marginTop: 16 },
  primaryButton: { backgroundColor: colors.primary, borderRadius: 16, minHeight: 52, alignItems: 'center', justifyContent: 'center' },
  primaryButtonText: { color: colors.white, fontFamily: fonts.displayBold, fontSize: 17 },
  secondaryButton: {
    backgroundColor: colors.primarySoft,
    borderRadius: 16,
    minHeight: 52,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryButtonText: { color: colors.primaryDark, fontFamily: fonts.bodyHeavy, fontSize: 16 },
  disabledButton: { opacity: 0.6 },
  inviteBox: { marginTop: 16, padding: 16, borderRadius: radii.md, backgroundColor: colors.ground, alignItems: 'center' },
  inviteLabel: { ...text.eyebrow, textTransform: 'uppercase' },
  inviteCode: { marginTop: 6, fontFamily: fonts.displayBold, fontSize: 30, letterSpacing: 4, color: colors.ink },
  inviteLink: { marginTop: 4, color: colors.primaryDark, fontFamily: fonts.bodyBold, fontSize: 13 },
  shareButton: { marginTop: 14, alignSelf: 'stretch' },
});
