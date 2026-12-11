import { Linking, Platform } from "react-native";
import Constants from "expo-constants";
import * as Notifications from "expo-notifications";
import {
  collection,
  deleteDoc,
  doc,
  serverTimestamp,
  setDoc,
} from "@react-native-firebase/firestore";
import { db } from "../firebase";
import { Profile } from "../types";

const DEFAULT_CHANNEL_ID = "default";

export type NotificationAccessState = {
  granted: boolean;
  status: Notifications.PermissionStatus;
  canAskAgain: boolean;
};

function getProjectId() {
  const expoConfigExtra = Constants.expoConfig?.extra as
    | { eas?: { projectId?: string }; projectId?: string }
    | undefined;

  return (
    Constants.easConfig?.projectId ??
    expoConfigExtra?.eas?.projectId ??
    expoConfigExtra?.projectId ??
    null
  );
}

export async function registerForPushNotificationsAsync(
  requestPermission = true,
  devicePushToken?: Notifications.DevicePushToken
) {
  if (Platform.OS === "web") return null;

  // Android 13 does not display the notification permission prompt until a
  // channel exists. This must also complete before requesting an Expo token.
  if (Platform.OS === "android") {
    await Notifications.setNotificationChannelAsync(DEFAULT_CHANNEL_ID, {
      name: "Chore reminders",
      importance: Notifications.AndroidImportance.MAX,
      vibrationPattern: [0, 250, 250, 250],
      lightColor: "#2563EB",
    });
  }

  const existingPermissions = await Notifications.getPermissionsAsync();
  const { status: existingStatus } = existingPermissions;
  let finalStatus = existingStatus;
  let canAskAgain = existingPermissions.canAskAgain;
  if (
    requestPermission &&
    existingStatus !== "granted" &&
    existingPermissions.canAskAgain
  ) {
    const requestedPermissions = await Notifications.requestPermissionsAsync();
    finalStatus = requestedPermissions.status;
    canAskAgain = requestedPermissions.canAskAgain;
  }

  console.info("[notifications] permission checked", {
    platform: Platform.OS,
    existingStatus,
    finalStatus,
    canAskAgain,
  });

  if (finalStatus !== "granted") {
    console.warn("[notifications] registration blocked by OS permission", {
      platform: Platform.OS,
      finalStatus,
      canAskAgain,
    });
    return null;
  }

  const projectId = getProjectId();
  if (!projectId) {
    throw new Error("Missing EAS project ID for push notifications.");
  }

  const pushToken = (await Notifications.getExpoPushTokenAsync({
    projectId,
    ...(devicePushToken ? { devicePushToken } : {}),
  })).data;
  console.info("[notifications] Expo push token ready", {
    platform: Platform.OS,
    projectIdPresent: true,
  });
  return pushToken;
}

export async function getNotificationAccessState(): Promise<NotificationAccessState> {
  if (Platform.OS === "web") {
    return {
      granted: false,
      status: Notifications.PermissionStatus.UNDETERMINED,
      canAskAgain: false,
    };
  }

  const permissions = await Notifications.getPermissionsAsync();
  return {
    granted: permissions.status === "granted",
    status: permissions.status,
    canAskAgain: permissions.canAskAgain,
  };
}

export async function openNotificationSettingsAsync() {
  await Linking.openSettings();
}

export async function savePrivatePushToken(
  profile: Profile,
  pushToken: string,
  devicePushToken?: Notifications.DevicePushToken
) {
  // The Expo token is enough to receive pushes. A temporary failure to read
  // the native token must not prevent the device from registering at all.
  let nativeToken: Notifications.DevicePushToken | null = devicePushToken ?? null;
  if (Platform.OS === "android" && !nativeToken) {
    try {
      nativeToken = await Notifications.getDevicePushTokenAsync();
    } catch (error) {
      console.warn("[notifications] native token unavailable; using Expo token", error);
    }
  }
  const fcmToken = nativeToken && typeof nativeToken.data === "string"
    ? nativeToken.data
    : null;

  await setDoc(
    doc(collection(db, "memberPrivate"), profile.uid),
    {
      familyCode: profile.familyCode,
      pushToken,
      ...(fcmToken ? { fcmToken } : {}),
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );
}

export async function syncPrivatePushToken(
  profile: Profile,
  requestPermission = true,
  devicePushToken?: Notifications.DevicePushToken
) {
  console.info("[notifications] private token sync started", { role: profile.role });
  const pushToken = await registerForPushNotificationsAsync(requestPermission, devicePushToken);
  if (!pushToken) return null;
  await savePrivatePushToken(profile, pushToken, devicePushToken);
  console.info("[notifications] private token sync completed", { role: profile.role });
  return pushToken;
}

/**
 * Forget this device's push tokens for the signed-in member, so a phone that
 * signs out stops receiving that family's notifications. Best effort: sign-out
 * must still work offline.
 */
export async function clearPrivatePushToken(uid: string, timeoutMs = 4000) {
  if (Platform.OS === "web") return;
  // Offline, the delete only settles once the phone reconnects, so don't let
  // it hold up sign-out. If it never reaches the server, the next person to
  // sign in on this phone takes the token over (releaseSharedPushTokens).
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      deleteDoc(doc(collection(db, "memberPrivate"), uid)),
      new Promise<void>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Timed out clearing push token")), timeoutMs);
      }),
    ]);
  } catch (error) {
    console.warn("[notifications] could not clear push token on sign-out", error);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
