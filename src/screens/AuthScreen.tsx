import React, { useState } from "react";
import {
  Alert,
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { auth } from "../firebase";
import {
  createUserWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInAnonymously,
  signInWithEmailAndPassword,
} from "@react-native-firebase/auth";
import { cardShadow, colors, field, fonts, placeholderColor, radii, text } from "../theme";

export function AuthScreen() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [isLogin, setIsLogin] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [resettingPassword, setResettingPassword] = useState(false);
  const [joiningAsChild, setJoiningAsChild] = useState(false);

  const normalizedEmail = email.trim().toLowerCase();

  const handleAuth = async () => {
    if (!normalizedEmail || !password) {
      Alert.alert("Required", "Enter both your email and password.");
      return;
    }

    setSubmitting(true);
    try {
      if (isLogin) {
        await signInWithEmailAndPassword(auth, normalizedEmail, password);
      } else {
        const credential = await createUserWithEmailAndPassword(auth, normalizedEmail, password);
        await sendEmailVerification(credential.user);
        Alert.alert(
          "Verify Your Email",
          "We sent a verification link. Open it before finishing setup."
        );
      }
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : "Authentication failed.";
      Alert.alert("Auth Error", message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleJoinAsChild = async () => {
    setJoiningAsChild(true);
    try {
      await signInAnonymously(auth);
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : "Unable to start child setup.";
      Alert.alert("Child Setup Failed", message);
    } finally {
      setJoiningAsChild(false);
    }
  };

  const handlePasswordReset = async () => {
    if (!normalizedEmail) {
      Alert.alert("Email Required", "Enter your email first so we know where to send the reset link.");
      return;
    }

    setResettingPassword(true);
    try {
      await sendPasswordResetEmail(auth, normalizedEmail);
      Alert.alert("Reset Email Sent", "Check your inbox for the password reset link.");
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : "Unable to send a reset email right now.";
      Alert.alert("Reset Failed", message);
    } finally {
      setResettingPassword(false);
    }
  };

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.center}
      keyboardShouldPersistTaps="handled"
    >
      <View style={styles.brandMark} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Ionicons name="sparkles" size={34} color={colors.white} />
      </View>
      <Text style={styles.title}>{isLogin ? "Welcome back" : "Create account"}</Text>
      <Text style={styles.subtitle}>
        {isLogin ? "Sign in to see today's chores." : "Parents start here. Kids join with an invite code."}
      </Text>

      <View style={styles.card}>
        <Text style={styles.label}>Email</Text>
        <TextInput
          style={styles.input}
          placeholder="you@example.com"
          placeholderTextColor={placeholderColor}
          value={email}
          onChangeText={setEmail}
          autoCapitalize="none"
          keyboardType="email-address"
          autoComplete="email"
          accessibilityLabel="Email"
        />
        <Text style={styles.label}>Password</Text>
        <TextInput
          style={styles.input}
          placeholder="Password"
          placeholderTextColor={placeholderColor}
          value={password}
          onChangeText={setPassword}
          secureTextEntry
          autoComplete={isLogin ? "password" : "new-password"}
          accessibilityLabel="Password"
        />
        <TouchableOpacity
          accessibilityRole="button"
          style={[styles.primaryBtn, submitting && styles.disabledBtn]}
          onPress={handleAuth}
          disabled={submitting}
        >
          {submitting ? (
            <ActivityIndicator color={colors.white} />
          ) : (
            <Text style={styles.primaryBtnText}>{isLogin ? "Sign In" : "Sign Up"}</Text>
          )}
        </TouchableOpacity>
        {isLogin ? (
          <TouchableOpacity
            accessibilityRole="button"
            onPress={handlePasswordReset}
            style={styles.secondaryAction}
            disabled={resettingPassword}
          >
            <Text style={styles.linkText}>
              {resettingPassword ? "Sending reset link..." : "Forgot password?"}
            </Text>
          </TouchableOpacity>
        ) : (
          <Text style={styles.helperText}>
            New accounts need email verification before they can join or create a family.
          </Text>
        )}
      </View>

      <TouchableOpacity accessibilityRole="button" onPress={() => setIsLogin(!isLogin)} style={styles.switchAction}>
        <Text style={styles.switchText}>
          {isLogin ? "Need an account? " : "Have an account? "}
          <Text style={styles.linkText}>{isLogin ? "Sign Up" : "Sign In"}</Text>
        </Text>
      </TouchableOpacity>

      <View style={styles.dividerRow}>
        <View style={styles.divider} />
        <Text style={styles.dividerText}>or</Text>
        <View style={styles.divider} />
      </View>

      <TouchableOpacity
        accessibilityRole="button"
        style={[styles.childBtn, joiningAsChild && styles.disabledBtn]}
        onPress={handleJoinAsChild}
        disabled={joiningAsChild || submitting}
      >
        <View style={styles.childIcon}>
          <Ionicons name="happy" size={26} color={colors.white} />
        </View>
        <View style={styles.childCopy}>
          {joiningAsChild ? (
            <ActivityIndicator color={colors.bounty} style={styles.childSpinner} />
          ) : (
            <Text style={styles.childBtnText}>Join as a Child</Text>
          )}
          <Text style={styles.childHelperText}>
            Children only need a one-time invite code from a parent—no email account required.
          </Text>
        </View>
        <Ionicons name="chevron-forward" size={22} color={colors.bountyInk} />
      </TouchableOpacity>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.ground },
  center: { flexGrow: 1, justifyContent: 'center', alignItems: 'center', padding: 22, paddingVertical: 40 },
  brandMark: {
    width: 72,
    height: 72,
    borderRadius: 24,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
    transform: [{ rotate: '-6deg' }],
  },
  title: { ...text.screenTitle, fontSize: 32, lineHeight: 38, textAlign: 'center' },
  subtitle: { ...text.body, color: colors.inkMuted, textAlign: 'center', marginTop: 4, marginBottom: 20 },
  card: { width: '100%', maxWidth: 440, backgroundColor: colors.surface, borderRadius: radii.xl, padding: 20, ...cardShadow },
  label: text.label,
  input: { ...field, marginBottom: 14 },
  primaryBtn: {
    backgroundColor: colors.primary,
    borderRadius: 16,
    minHeight: 52,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
  },
  disabledBtn: { opacity: 0.7 },
  primaryBtnText: { color: colors.white, fontFamily: fonts.displayBold, fontSize: 18 },
  helperText: { ...text.meta, marginTop: 14, lineHeight: 19, textAlign: 'center' },
  secondaryAction: { marginTop: 14, alignSelf: 'center', minHeight: 32, justifyContent: 'center' },
  linkText: { color: colors.primaryDark, fontFamily: fonts.bodyHeavy, fontSize: 15 },
  switchAction: { marginTop: 18, minHeight: 44, justifyContent: 'center' },
  switchText: { ...text.body, color: colors.inkMuted },
  dividerRow: { width: '100%', maxWidth: 440, flexDirection: 'row', alignItems: 'center', marginVertical: 14 },
  divider: { flex: 1, height: 2, borderRadius: 1, backgroundColor: colors.line },
  dividerText: { marginHorizontal: 12, fontFamily: fonts.bodyHeavy, color: colors.inkMuted },
  childBtn: {
    width: '100%',
    maxWidth: 440,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.bountySoft,
    borderRadius: radii.lg,
    padding: 14,
  },
  childIcon: {
    width: 48,
    height: 48,
    borderRadius: 16,
    backgroundColor: colors.bounty,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  childCopy: { flex: 1, marginRight: 8 },
  childSpinner: { alignSelf: 'flex-start' },
  childBtnText: { fontFamily: fonts.display, fontSize: 19, color: colors.bountyInk },
  childHelperText: { fontFamily: fonts.bodyBold, color: colors.bountyMuted, fontSize: 13, lineHeight: 18, marginTop: 2 },
});
