import React, { useEffect, useState } from "react";
import { Alert, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import type { User } from "@react-native-firebase/auth";
import { Profile, Role } from "../types";
import { createFamily, joinWithInvite } from "../utils/callableFunctions";
import { registerForPushNotificationsAsync } from "../utils/notifications";
import { cardShadow, colors, field, fonts, placeholderColor, radii, text } from "../theme";

type SignupMode = "create" | "join";

export function ProfileSetup({
  user,
  onSave,
  initialInviteCode,
}: {
  user: User;
  onSave: (p: Profile) => void;
  initialInviteCode?: string | null;
}) {
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [mode, setMode] = useState<SignupMode>(user.isAnonymous ? "join" : "create");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const normalizedInviteCode = initialInviteCode?.trim().toUpperCase();
    if (!normalizedInviteCode) return;
    setMode("join");
    setCode(normalizedInviteCode);
  }, [initialInviteCode]);

  const saveProfile = async () => {
    const displayName = name.trim();
    const inviteCode = code.trim().toUpperCase();
    if (!displayName) {
      Alert.alert("Required", "Your name is needed.");
      return;
    }
    if (mode === "join" && !inviteCode) {
      Alert.alert("Required", "An invite code is needed to join a family.");
      return;
    }

    setSaving(true);
    try {
      const token = await registerForPushNotificationsAsync();
      let familyCode = "";
      let role: Role = "parent";

      if (mode === "create") {
        const result = await createFamily({
          displayName,
          pushToken: token || null,
        });
        familyCode = result.familyCode;
      } else {
        const result = await joinWithInvite({
          displayName,
          code: inviteCode,
          pushToken: token || null,
        });
        familyCode = result.familyCode;
        role = result.role;
      }

      const profile: Profile = {
        uid: user.uid,
        displayName,
        familyCode,
        role,
        points: 0,
        pushToken: token || null,
      };

      onSave(profile);
    } catch (error) {
      console.error("Error saving profile:", error);
      const err = error as { code?: string; message?: string; details?: unknown } | null;
      const detailsText = err?.details
        ? (typeof err.details === "string" ? err.details : JSON.stringify(err.details))
        : null;
      const parts = [
        err?.message || "Could not save profile. Please try again.",
        err?.code ? `Code: ${err.code}` : null,
        detailsText ? `Details: ${detailsText}` : null,
      ].filter(Boolean);
      Alert.alert("Error", parts.join("\n"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.center} keyboardShouldPersistTaps="handled">
      <View style={styles.iconWrap} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Ionicons name="home" size={32} color={colors.white} />
      </View>
      <Text style={styles.title}>Set up your family</Text>
      <View style={styles.formCard}>
        <Text style={styles.label}>What are you doing?</Text>
        <View style={styles.segmentRow}>
          {([
            ...(!user.isAnonymous ? [{ key: "create", label: "Create Family", icon: "add-circle" } as const] : []),
            { key: "join", label: "Join With Invite", icon: "key" } as const,
          ]).map((option) => {
            const active = mode === option.key;
            return (
              <TouchableOpacity
                key={option.key}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                style={[styles.segment, active && styles.segmentActive]}
                onPress={() => setMode(option.key)}
              >
                <Ionicons name={option.icon} size={18} color={active ? colors.white : colors.inkMuted} />
                <Text style={[styles.segmentText, active && styles.segmentTextActive]}>
                  {option.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
        <Text style={[styles.label, styles.labelSpaced]}>Your Name</Text>
        <TextInput
          style={styles.input}
          value={name}
          onChangeText={setName}
          placeholder="e.g. Mom, Billy"
          placeholderTextColor={placeholderColor}
          accessibilityLabel="Your name"
        />
        {mode === "join" ? (
          <>
            <Text style={[styles.label, styles.labelSpaced]}>Invite Code</Text>
            <TextInput
              style={[styles.input, styles.codeInput]}
              value={code}
              onChangeText={setCode}
              placeholder="One-time invite code"
              placeholderTextColor={placeholderColor}
              autoCapitalize="characters"
              autoCorrect={false}
              accessibilityLabel="Invite code"
            />
            <Text style={styles.helperText}>
              Invite links open this screen automatically. You can still paste or type the code manually.
            </Text>
          </>
        ) : (
          <Text style={styles.helperText}>
            Creating a family makes you the first parent. You can invite everyone else after setup.
          </Text>
        )}
        <TouchableOpacity
          accessibilityRole="button"
          style={[styles.primaryBtn, saving && styles.primaryBtnDisabled]}
          onPress={saveProfile}
          disabled={saving}
        >
          <Text style={styles.primaryBtnText}>
            {saving ? "Working..." : mode === "create" ? "Create Family" : "Join Family"}
          </Text>
        </TouchableOpacity>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.ground },
  center: { flexGrow: 1, justifyContent: 'center', alignItems: 'center', padding: 22, paddingVertical: 40 },
  iconWrap: {
    width: 68,
    height: 68,
    borderRadius: 22,
    backgroundColor: colors.done,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  title: { ...text.screenTitle, textAlign: 'center' },
  formCard: { backgroundColor: colors.surface, borderRadius: radii.xl, padding: 20, marginTop: 18, width: '100%', maxWidth: 440, ...cardShadow },
  label: text.label,
  labelSpaced: { marginTop: 18 },
  helperText: { ...text.meta, lineHeight: 19, marginTop: 2 },
  input: { ...field, marginBottom: 10 },
  codeInput: { fontFamily: fonts.displayBold, fontSize: 20, letterSpacing: 2 },
  segmentRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  segment: {
    flexGrow: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 46,
    paddingHorizontal: 14,
    borderRadius: 14,
    backgroundColor: colors.ground,
    borderWidth: 2,
    borderColor: colors.line,
  },
  segmentActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  segmentText: { fontFamily: fonts.bodyHeavy, fontSize: 15, color: colors.inkMuted },
  segmentTextActive: { color: colors.white },
  primaryBtn: { backgroundColor: colors.primary, borderRadius: 16, minHeight: 52, alignItems: 'center', justifyContent: 'center', width: '100%', marginTop: 24 },
  primaryBtnDisabled: { opacity: 0.7 },
  primaryBtnText: { color: colors.white, fontFamily: fonts.displayBold, fontSize: 18 },
});
