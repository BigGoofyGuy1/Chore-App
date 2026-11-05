import { Platform } from "react-native";

// Expo only inlines EXPO_PUBLIC_* values when referenced directly.
// Dynamic lookups can silently send an intended emulator run to Firebase.
const configuredHost = process.env.EXPO_PUBLIC_FIREBASE_EMULATOR_HOST?.trim();

const defaultHost = Platform.OS === "android" ? "10.0.2.2" : "localhost";

export const firebaseEmulatorHost = configuredHost || defaultHost;

export const shouldUseFirebaseEmulators =
  __DEV__ &&
  process.env.EXPO_PUBLIC_DISABLE_EMULATORS !== "1" &&
  (process.env.EXPO_PUBLIC_FORCE_FIREBASE_EMULATORS === "1" || Boolean(configuredHost));
