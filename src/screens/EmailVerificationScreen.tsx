import React, { useState } from "react";
import { ActivityIndicator, Alert, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import type { User } from "@react-native-firebase/auth";
import { sendEmailVerification } from "@react-native-firebase/auth";
import { Ionicons } from "@expo/vector-icons";
import { cardShadow, colors, fonts, radii, text } from "../theme";
import { errorMessage } from "../utils/errors";

type EmailVerificationScreenProps = {
  user: User;
  onRefresh: () => Promise<void>;
  onSignOut: () => Promise<void>;
};

export function EmailVerificationScreen({
  user,
  onRefresh,
  onSignOut,
}: EmailVerificationScreenProps) {
  const [sending, setSending] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  const handleResend = async () => {
    setSending(true);
    try {
      await sendEmailVerification(user);
      Alert.alert("Verification Sent", "We sent a fresh verification link to your inbox.");
    } catch (error: unknown) {
      const message = errorMessage(error, "Unable to resend verification right now.");
      Alert.alert("Resend Failed", message);
    } finally {
      setSending(false);
    }
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setRefreshing(false);
    }
  };

  const handleSignOut = async () => {
    setSigningOut(true);
    try {
      await onSignOut();
    } finally {
      setSigningOut(false);
    }
  };

  return (
    <View style={styles.center}>
      <View style={styles.card}>
        <View style={styles.iconWrap} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Ionicons name="mail-unread" size={32} color={colors.primary} />
        </View>
        <Text style={styles.title}>Verify your email</Text>
        <Text style={styles.body}>
          Finish verifying <Text style={styles.email}>{user.email || "your account"}</Text> before creating or joining a family.
        </Text>

        <TouchableOpacity accessibilityRole="button" style={[styles.primaryBtn, refreshing && styles.disabledBtn]} onPress={handleRefresh} disabled={refreshing}>
          {refreshing ? <ActivityIndicator color={colors.white} /> : <Text style={styles.primaryBtnText}>I Verified My Email</Text>}
        </TouchableOpacity>

        <TouchableOpacity accessibilityRole="button" style={[styles.secondaryBtn, sending && styles.disabledBtn]} onPress={handleResend} disabled={sending}>
          {sending ? <ActivityIndicator color={colors.primaryDark} /> : <Text style={styles.secondaryBtnText}>Resend Verification Email</Text>}
        </TouchableOpacity>

        <TouchableOpacity accessibilityRole="button" style={styles.linkBtn} onPress={handleSignOut} disabled={signingOut}>
          <Text style={styles.linkText}>{signingOut ? "Signing out..." : "Use a Different Account"}</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, justifyContent: "center", alignItems: "center", padding: 22, backgroundColor: colors.ground },
  card: { width: "100%", maxWidth: 440, backgroundColor: colors.surface, borderRadius: radii.xl, padding: 24, alignItems: "center", ...cardShadow },
  iconWrap: {
    width: 68,
    height: 68,
    borderRadius: 34,
    backgroundColor: colors.primarySoft,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 14,
  },
  title: { ...text.screenTitle, textAlign: "center" },
  body: { ...text.body, marginTop: 10, lineHeight: 22, color: colors.inkMuted, textAlign: "center" },
  email: { fontFamily: fonts.bodyHeavy, color: colors.ink },
  primaryBtn: { alignSelf: "stretch", marginTop: 24, backgroundColor: colors.primary, borderRadius: 16, minHeight: 52, alignItems: "center", justifyContent: "center" },
  secondaryBtn: { alignSelf: "stretch", marginTop: 12, backgroundColor: colors.primarySoft, borderRadius: 16, minHeight: 52, alignItems: "center", justifyContent: "center" },
  disabledBtn: { opacity: 0.7 },
  primaryBtnText: { color: colors.white, fontFamily: fonts.displayBold, fontSize: 18 },
  secondaryBtnText: { color: colors.primaryDark, fontFamily: fonts.bodyHeavy, fontSize: 16 },
  linkBtn: { marginTop: 16, minHeight: 44, alignItems: "center", justifyContent: "center" },
  linkText: { color: colors.primaryDark, fontFamily: fonts.bodyHeavy, fontSize: 15 },
});
