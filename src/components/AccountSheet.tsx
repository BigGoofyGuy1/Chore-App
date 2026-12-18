import React from 'react';
import { Modal, Pressable, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { Profile } from '../types';
import { Avatar } from './Avatar';
import { AppVersionInfo } from './AppVersionInfo';
import { colors, fonts, radii, text } from '../theme';

interface AccountSheetProps {
  visible: boolean;
  profile: Profile;
  onClose: () => void;
  onSignOut: () => void;
}

/** A kid's account info, opened by tapping their picture on Today. Replaces the kids' Family tab. */
export const AccountSheet: React.FC<AccountSheetProps> = ({ visible, profile, onClose, onSignOut }) => {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <Pressable style={styles.overlay} onPress={onClose} accessibilityLabel="Close">
        <Pressable style={[styles.sheet, { paddingBottom: 20 + insets.bottom }]} onPress={() => undefined}>
          <View style={styles.header}>
            <Avatar uid={profile.uid} name={profile.displayName} size={52} />
            <View style={styles.headerCopy}>
              <Text style={styles.name}>{profile.displayName}</Text>
              <Text style={styles.meta}>Signed in on this phone</Text>
            </View>
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="Close" style={styles.closeButton} onPress={onClose}>
              <Ionicons name="close" size={22} color={colors.ink} />
            </TouchableOpacity>
          </View>
          <TouchableOpacity
            accessibilityRole="button"
            style={styles.signOutButton}
            onPress={() => {
              onClose();
              onSignOut();
            }}
          >
            <Ionicons name="log-out-outline" size={20} color={colors.redo} />
            <Text style={styles.signOutText}>Sign Out</Text>
          </TouchableOpacity>
          <AppVersionInfo />
        </Pressable>
      </Pressable>
    </Modal>
  );
};

const styles = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(27,27,58,0.45)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: colors.ground, borderTopLeftRadius: radii.xl, borderTopRightRadius: radii.xl, paddingHorizontal: 20, paddingTop: 18 },
  header: { flexDirection: 'row', alignItems: 'center', marginBottom: 20 },
  headerCopy: { flex: 1, marginLeft: 12 },
  name: { ...text.sectionTitle },
  meta: { ...text.meta, marginTop: 2 },
  closeButton: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  signOutButton: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    backgroundColor: colors.redoSoft, borderColor: colors.redoBorder, borderWidth: 2, borderRadius: radii.md, paddingVertical: 14,
  },
  signOutText: { fontFamily: fonts.bodyHeavy, fontSize: 16, color: colors.redo },
});
