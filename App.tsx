import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  AppState,
  Linking,
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { StatusBar } from "expo-status-bar";
import * as Notifications from "expo-notifications";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { useFonts, Fredoka_600SemiBold, Fredoka_700Bold } from "@expo-google-fonts/fredoka";
import { Nunito_600SemiBold, Nunito_700Bold, Nunito_800ExtraBold } from "@expo-google-fonts/nunito";

import { db, auth } from "./src/firebase";
import { 
  collection, 
  doc, 
  getDoc, 
  onSnapshot,
} from "@react-native-firebase/firestore";
import { onAuthStateChanged, signOut } from "@react-native-firebase/auth";
import type { User } from "@react-native-firebase/auth";
import { Chore, Profile } from "./src/types";
import { useFamilyData } from "./src/hooks/useFamilyData";
import { useChoreActions } from "./src/hooks/useChoreActions";
import { clearChoreReminders, syncChoreReminders } from "./src/utils/choreReminders";
import {
  clearPrivatePushToken,
  getNotificationAccessState,
  openNotificationSettingsAsync,
  syncPrivatePushToken,
} from "./src/utils/notifications";
import {
  migrateFamilyPrivateData,
  removeFamilyMember,
  repairMyMembership,
} from "./src/utils/callableFunctions";

// Screens & Components
import { AuthScreen } from "./src/screens/AuthScreen";
import { EmailVerificationScreen } from "./src/screens/EmailVerificationScreen";
import { ProfileSetup } from "./src/screens/ProfileSetup";
import { ChildDashboard } from "./src/screens/ChildDashboard";
import { ParentDashboard } from "./src/screens/ParentDashboard";
import { AssignScreen } from "./src/screens/AssignScreen";
import { StoreScreen } from "./src/screens/StoreScreen";
import { FamilyScreen } from "./src/screens/FamilyScreen";
import { ParentSettingsScreen } from "./src/screens/ParentSettingsScreen";
import { PlannerScreen } from "./src/screens/PlannerScreen";
import { ChoreDetailModal } from "./src/components/ChoreDetailModal";
import { ExtraChoreSheet } from "./src/components/ExtraChoreSheet";
import { AccountSheet } from "./src/components/AccountSheet";
import { extrasAllowedFor } from "./src/utils/familySettings";
import { NavBtn } from "./src/components/NavBtn";
import { ParentWebPortal } from "./src/components/ParentWebPortal";
import { AppErrorBoundary } from "./src/components/AppErrorBoundary";
import { UpdateBanner } from "./src/components/UpdateBanner";
import { snapshotExists } from "./src/utils/firestoreSnapshot";
import { colors, fonts } from "./src/theme";

// Without a notification handler, Expo drops foreground notifications by default.
if (Platform.OS !== "web") {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    }),
  });
}

function extractInviteCodeFromUrl(url: string | null) {
  if (!url) return null;

  try {
    const parsed = new URL(url);
    const code = parsed.searchParams.get("code");
    if (code) return code.trim().toUpperCase();
  } catch (error) {
    console.warn("Failed to parse invite URL", error);
  }

  const match = url.match(/[?&]code=([A-Z0-9]+)/i);
  return match ? match[1].toUpperCase() : null;
}

function AppContent() {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loadingProfile, setLoadingProfile] = useState(true);
  const [profileLoadError, setProfileLoadError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<string>("Today");
  const [selectedChore, setSelectedChore] = useState<Chore | null>(null);
  const [extraSheetOpen, setExtraSheetOpen] = useState(false);
  const [accountSheetOpen, setAccountSheetOpen] = useState(false);
  const [pendingInviteCode, setPendingInviteCode] = useState<string | null>(null);
  const [notificationIssue, setNotificationIssue] = useState<"permission" | "registration" | null>(null);
  const [notificationSyncVersion, setNotificationSyncVersion] = useState(0);
  const signOutRequestedRef = useRef(false);
  const activeProfileRef = useRef<Profile | null>(null);
  const pushTokenSyncRef = useRef<string | null>(null);
  const notificationSyncPromiseRef = useRef<{
    uid: string;
    promise: Promise<string | null>;
  } | null>(null);
  const tokenRefreshLastStartedAtRef = useRef(0);
  const privateMigrationRef = useRef<string | null>(null);

  const syncNotificationRegistration = useCallback(async (
    currentProfile: Profile,
    requestPermission = true,
    devicePushToken?: Notifications.DevicePushToken
  ) => {
    if (Platform.OS === "web") return null;
    if (notificationSyncPromiseRef.current?.uid === currentProfile.uid) {
      return notificationSyncPromiseRef.current.promise;
    }

    const syncPromise = (async () => {
      try {
        try {
          const pushToken = await syncPrivatePushToken(currentProfile, requestPermission, devicePushToken);
          const access = await getNotificationAccessState();
          if (activeProfileRef.current?.uid === currentProfile.uid) {
            setNotificationIssue(access.granted && pushToken ? null : access.granted ? "registration" : "permission");
            if (access.granted) setNotificationSyncVersion((version) => version + 1);
          }
          return pushToken;
        } catch (error) {
          const access = await getNotificationAccessState().catch(() => null);
          if (activeProfileRef.current?.uid === currentProfile.uid) {
            setNotificationIssue(access && !access.granted ? "permission" : "registration");
            if (access?.granted) setNotificationSyncVersion((version) => version + 1);
          }
          throw error;
        }
      } finally {
        if (notificationSyncPromiseRef.current?.uid === currentProfile.uid) {
          notificationSyncPromiseRef.current = null;
        }
      }
    })();

    notificationSyncPromiseRef.current = { uid: currentProfile.uid, promise: syncPromise };
    return syncPromise;
  }, []);

  const loadSignedInProfile = async (u: User) => {
    setUser(u);
    setProfile(null);
    setProfileLoadError(null);

    if (!u.isAnonymous && !u.emailVerified) {
      setActiveTab("Today");
      return;
    }

    if (!signOutRequestedRef.current) {
      const snap = await getDoc(doc(collection(db, "members"), u.uid));
      if (snapshotExists(snap)) {
        let p = { uid: u.uid, ...(snap.data() as Omit<Profile, "uid">) } as Profile;
        const rawRole = typeof p.role === "string" ? p.role.trim() : "";
        const normalizedRole = rawRole.toLowerCase();
        if (
          (normalizedRole !== "parent" && normalizedRole !== "child") ||
          rawRole !== normalizedRole
        ) {
          const repaired = await repairMyMembership();
          p = { ...repaired, uid: u.uid } as Profile;
        }
        setProfile(p);
        setActiveTab(p.role === "parent" ? "Review" : "Today");
      }
    }
  };

  const applyInviteCode = (rawCode: string | null) => {
    const normalized = rawCode?.trim().toUpperCase();
    if (!normalized) return;
    setPendingInviteCode(normalized);
  };

  // Auth Listener
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (u) => {
      setLoadingProfile(true);

      if (!u) {
        pushTokenSyncRef.current = null;
        clearChoreReminders().catch((error) => {
          console.error("[notifications] reminder cleanup failed", error);
        });
        setUser(null);
        setProfile(null);
        setProfileLoadError(null);
        signOutRequestedRef.current = false;
        setLoadingProfile(false);
        return;
      }

      try {
        await loadSignedInProfile(u);
      } catch (e) {
        console.error("Failed to load signed-in profile", e);
        setProfileLoadError(e instanceof Error ? e.message : "Unable to load your family profile.");
      } finally {
        signOutRequestedRef.current = false;
        setLoadingProfile(false);
      }
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    Linking.getInitialURL()
      .then((url) => applyInviteCode(extractInviteCodeFromUrl(url)))
      .catch((error) => console.error("Failed to read initial URL", error));

    const subscription = Linking.addEventListener("url", ({ url }) => {
      applyInviteCode(extractInviteCodeFromUrl(url));
    });

    return () => subscription.remove();
  }, []);

  useEffect(() => {
    if (Platform.OS === "web") return;
    const routeNotificationResponse = (response: Notifications.NotificationResponse) => {
      const data = response.notification.request.content.data;
      const type = typeof data?.type === "string" ? data.type : "unknown";
      console.info("[notifications] notification opened", { type });
      if (type === "chore-submitted") setActiveTab("Review");
      else if (type.startsWith("reward-")) setActiveTab("Store");
      else setActiveTab("Today");
    };

    const receivedSubscription = Notifications.addNotificationReceivedListener((notification) => {
      const type = notification.request.content.data?.type;
      console.info("[notifications] notification received", {
        type: typeof type === "string" ? type : "unknown",
      });
    });
    const responseSubscription = Notifications.addNotificationResponseReceivedListener(
      routeNotificationResponse
    );
    const tokenSubscription = Notifications.addPushTokenListener((devicePushToken) => {
      const currentProfile = activeProfileRef.current;
      if (!currentProfile) return;
      const now = Date.now();
      if (now - tokenRefreshLastStartedAtRef.current < 30_000) return;
      tokenRefreshLastStartedAtRef.current = now;
      console.info("[notifications] native push token changed; refreshing Expo token");
      syncNotificationRegistration(currentProfile, false, devicePushToken).catch((error) => {
        console.error("[notifications] token refresh failed", error);
      });
    });

    Notifications.getLastNotificationResponseAsync()
      .then((response) => {
        if (response) routeNotificationResponse(response);
      })
      .catch((error) => console.error("[notifications] initial response read failed", error));

    return () => {
      receivedSubscription.remove();
      responseSubscription.remove();
      tokenSubscription.remove();
    };
  }, [syncNotificationRegistration]);

  const {
    chores: loadedChores,
    choreTemplates,
    familyMembers,
    rewards,
    familySettings,
    routines,
    routineCompletions,
    calendarEvents,
    loading: loadingData,
    error: familyDataError,
    refresh: refreshFamilyData,
  } = useFamilyData(profile);
  const {
    handleApprove,
    handleRedo,
    handleDecline,
    uploadProof,
    submitExtraChore,
    uploading,
    decidingChoreId,
  } = useChoreActions(profile, familyMembers);
  // Missed scheduled chores never show up as work to do; only the parent's
  // "Missed this week" list uses them. Declined extras only show on the kid's
  // own "I did a chore" list.
  const { chores, missedChores, extraChores } = useMemo(() => {
    const open: Chore[] = [];
    const missed: Chore[] = [];
    const extras: Chore[] = [];
    loadedChores.forEach((chore) => {
      if (chore.isExtra) extras.push(chore);
      if (chore.status === "missed") missed.push(chore);
      else if (chore.status !== "declined") open.push(chore);
    });
    return { chores: open, missedChores: missed, extraChores: extras };
  }, [loadedChores]);

  useEffect(() => {
    activeProfileRef.current = profile;
    if (!profile) setNotificationIssue(null);
  }, [profile]);

  useEffect(() => {
    if (!profile || profile.role !== "child") return;
    if (loadingData) return;
    syncChoreReminders(profile, chores, familySettings.reminderSettings).catch((e) => {
      console.error("Failed to sync chore reminders", e);
    });
  }, [profile, chores, familySettings, loadingData, notificationSyncVersion]);

  useEffect(() => {
    if (!profile || pushTokenSyncRef.current === profile.uid) return;
    pushTokenSyncRef.current = profile.uid;
    syncNotificationRegistration(profile).catch((error) => {
      pushTokenSyncRef.current = null;
      console.error("[notifications] initial token sync failed", error);
    });
  }, [profile, syncNotificationRegistration]);

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (nextState) => {
      if (nextState !== "active") return;
      const currentProfile = activeProfileRef.current;
      if (!currentProfile) return;
      console.info("[notifications] app resumed; rechecking registration");
      syncNotificationRegistration(currentProfile, false).catch((error) => {
        console.error("[notifications] resume token sync failed", error);
      });
    });

    return () => subscription.remove();
  }, [syncNotificationRegistration]);

  useEffect(() => {
    if (!profile || profile.role !== "parent") return;
    if (privateMigrationRef.current === profile.familyCode) return;
    privateMigrationRef.current = profile.familyCode;
    migrateFamilyPrivateData().catch((error) => {
      privateMigrationRef.current = null;
      console.error("Failed to migrate family private data", error);
    });
  }, [profile]);

  const handleSaveProfile = (p: Profile) => {
    setProfile(p);
    setProfileLoadError(null);
    setPendingInviteCode(null);
    setActiveTab(p.role === "parent" ? "Review" : "Today");
  };

  const performSignOut = async () => {
    const previousProfile = profile;
    try {
      signOutRequestedRef.current = true;
      setLoadingProfile(true);
      setSelectedChore(null);
      setProfile(null);
      if (previousProfile?.uid) {
        await clearPrivatePushToken(previousProfile.uid);
      }
      await signOut(auth);
      Alert.alert("Signed Out");
    } catch (e: unknown) {
      signOutRequestedRef.current = false;
      setProfile(previousProfile);
      setLoadingProfile(false);
      const message = e instanceof Error ? e.message : "Unable to sign out right now.";
      Alert.alert("Error Signing Out", message);
    }
  };

  // A parent can remove this member from the family. When the server deletes
  // our profile, sign this phone out instead of leaving it on a broken screen.
  const profileUid = profile?.uid;
  useEffect(() => {
    if (!profileUid) return;
    const unsubscribe = onSnapshot(
      doc(collection(db, "members"), profileUid),
      (snap) => {
        if (snapshotExists(snap) || snap.metadata?.fromCache) return;
        if (signOutRequestedRef.current) return;
        signOutRequestedRef.current = true;
        setSelectedChore(null);
        setProfile(null);
        clearChoreReminders().catch(() => undefined);
        signOut(auth)
          .catch((error) => console.warn("Sign-out after removal failed", error))
          .finally(() => {
            Alert.alert(
              "Removed From Family",
              "A parent removed this account from the family. Ask them for a new invite to join again."
            );
          });
      },
      (error) => console.warn("Membership listener error", error)
    );
    return unsubscribe;
  }, [profileUid]);

  const handleRemoveMember = async (member: Profile) => {
    try {
      const result = await removeFamilyMember(member.uid);
      const name = result.displayName || member.displayName || "They";
      Alert.alert("Member Removed", `${name} is no longer in your family.`);
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : "Unable to remove this member right now.";
      Alert.alert("Couldn't Remove Member", message);
    }
  };

  const handleSignOut = async () => {
    if (auth.currentUser?.isAnonymous) {
      Alert.alert(
        "Remove Child From This Phone?",
        "This child account has no password. Signing out disconnects it permanently; a parent must create a new invite to reconnect the app.",
        [
          { text: "Cancel", style: "cancel" },
          { text: "Remove", style: "destructive", onPress: () => void performSignOut() },
        ]
      );
      return;
    }

    await performSignOut();
  };

  const handleVerificationRefresh = async () => {
    const currentUser = auth.currentUser;
    if (!currentUser) return;

    setLoadingProfile(true);
    try {
      await currentUser.reload();
      const refreshedUser = auth.currentUser;

      if (!refreshedUser) {
        setUser(null);
        setProfile(null);
        return;
      }

      await loadSignedInProfile(refreshedUser);

      if (!refreshedUser.emailVerified) {
        Alert.alert("Not Verified Yet", "Open the link in your inbox, then try again.");
      }
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : "Unable to refresh verification status.";
      if (auth.currentUser?.emailVerified) {
        setProfileLoadError(message);
      }
      Alert.alert("Refresh Failed", message);
    } finally {
      setLoadingProfile(false);
    }
  };

  const handleProfileRetry = async () => {
    const currentUser = auth.currentUser;
    if (!currentUser) return;

    setLoadingProfile(true);
    setProfileLoadError(null);
    try {
      await loadSignedInProfile(currentUser);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : "Unable to load your family profile.";
      console.error("Profile retry failed", error);
      setProfileLoadError(message);
    } finally {
      setLoadingProfile(false);
    }
  };

  const onApprove = async (chore: Chore) => {
    const success = await handleApprove(chore);
    if (success) setSelectedChore(null);
  };

  const onGiveLateCredit = async (chore: Chore) => {
    await handleApprove(chore, { late: true });
  };

  const onApproveExtra = async (chore: Chore, points: number) => {
    const success = await handleApprove(chore, { points });
    if (success) setSelectedChore(null);
  };

  const onDeclineExtra = async (chore: Chore) => {
    const success = await handleDecline(chore);
    if (success) setSelectedChore(null);
  };

  const onUploadProof = async (chore: Chore) => {
    const success = await uploadProof(chore);
    if (success) setSelectedChore(null);
  };

  const onRedo = async (chore: Chore, feedback: string) => {
    const success = await handleRedo(chore, feedback);
    if (success) setSelectedChore(null);
  };

  const liveSelectedChore = selectedChore
    ? chores.find((chore) => chore.id === selectedChore.id) ||
      (missedChores.some((chore) => chore.id === selectedChore.id) ? null : selectedChore)
    : null;

  if (loadingProfile || (user && profile && loadingData)) {
    return <View style={styles.center}><ActivityIndicator size="large" color={colors.primary} /></View>;
  }
  
  if (!user) {
    return <SafeAreaView style={styles.root}><AuthScreen /></SafeAreaView>;
  }

  if (!user.isAnonymous && !user.emailVerified) {
    return (
      <SafeAreaView style={styles.root}>
        <EmailVerificationScreen
          user={user}
          onRefresh={handleVerificationRefresh}
          onSignOut={handleSignOut}
        />
      </SafeAreaView>
    );
  }

  if (profileLoadError) {
    return (
      <SafeAreaView style={styles.root}>
        <StatusBar style="dark" />
        <View style={styles.profileErrorState}>
          <Text style={styles.profileErrorTitle}>Couldn&apos;t Load Your Family</Text>
          <Text style={styles.profileErrorText}>
            Check your connection and try again. Your existing account has not been changed.
          </Text>
          <Text style={styles.profileErrorDetail}>{profileLoadError}</Text>
          <TouchableOpacity
            style={styles.profileRetryBtn}
            accessibilityRole="button"
            onPress={handleProfileRetry}
          >
            <Text style={styles.profileRetryBtnText}>Try Again</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.profileSignOutBtn}
            accessibilityRole="button"
            onPress={handleSignOut}
          >
            <Text style={styles.profileSignOutBtnText}>Sign Out</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  if (!profile) {
    return (
      <SafeAreaView style={styles.root}>
        <ProfileSetup user={user} onSave={handleSaveProfile} initialInviteCode={pendingInviteCode} />
      </SafeAreaView>
    );
  }

  const renderContent = () => {
    switch (activeTab) {
      case "Today":
        return (
          <ChildDashboard
            key="today"
            profile={profile}
            chores={chores}
            rewards={rewards}
            familyMembers={familyMembers}
            routines={routines}
            routineCompletions={routineCompletions}
            calendarEvents={calendarEvents}
            scope="today"
            onPressChore={setSelectedChore}
            onOpenPlanner={() => setActiveTab("Planner")}
            onOpenAccount={profile.role === "child" ? () => setAccountSheetOpen(true) : undefined}
            extraChores={extraChores}
            onOpenExtraChore={
              profile.role === "child" && extrasAllowedFor(familySettings.extraChores, profile.uid)
                ? () => setExtraSheetOpen(true)
                : undefined
            }
          />
        );
      case "Week":
        return <ChildDashboard key="week" profile={profile} chores={chores} rewards={rewards} familyMembers={familyMembers} routines={routines} routineCompletions={routineCompletions} calendarEvents={calendarEvents} scope="week" onPressChore={setSelectedChore} onOpenPlanner={() => setActiveTab("Planner")} />;
      case "Review":
        return <ParentDashboard profile={profile} chores={chores} missedChores={missedChores} onGiveLateCredit={onGiveLateCredit} familyMembers={familyMembers} onPressChore={setSelectedChore} onApprove={onApprove} onApproveExtra={onApproveExtra} onDeclineExtra={onDeclineExtra} decidingChoreId={decidingChoreId} onOpenAssign={() => setActiveTab("Assign")} onRefresh={refreshFamilyData} />;
      case "Assign":
        return <AssignScreen profile={profile} familyMembers={familyMembers} templates={choreTemplates} />;
      case "Store":
        return <StoreScreen profile={profile} rewards={rewards} familyMembers={familyMembers} />;
      case "Planner":
        return <PlannerScreen profile={profile} familyMembers={familyMembers} routines={routines} calendarEvents={calendarEvents} />;
      case "Family":
        return (
          <FamilyScreen
            profile={profile}
            familyMembers={familyMembers}
            onSignOut={handleSignOut}
            onOpenSettings={profile.role === "parent" ? () => setActiveTab("Settings") : undefined}
            ownerUid={familySettings.ownerUid}
            onRemoveMember={profile.role === "parent" ? handleRemoveMember : undefined}
          />
        );
      case "Settings":
        return (
          <ParentSettingsScreen
            profile={profile}
            familyMembers={familyMembers}
            chores={chores}
            familySettings={familySettings}
          />
        );
      default:
        return null;
    }
  };

  const content = renderContent();
  const reviewCount = chores.filter((chore) => chore.status === "submitted").length;
  const isParentWebPortal = Platform.OS === "web" && profile.role === "parent";

  return (
    <SafeAreaView style={styles.root}>
      <StatusBar style="dark" />
      <UpdateBanner />
      {!!notificationIssue && (
        <View style={styles.notificationBanner}>
          <Text style={styles.notificationBannerText}>
            {notificationIssue === "permission"
              ? "Notifications are off. Chore alerts will not arrive."
              : "Notifications could not connect. Tap Retry to restore alerts."}
          </Text>
          <TouchableOpacity
            style={styles.notificationBannerButton}
            onPress={() => {
              if (notificationIssue === "permission") {
                openNotificationSettingsAsync().catch((error) => {
                  console.error("[notifications] settings open failed", error);
                  Alert.alert("Unable to Open Settings", "Open Android Settings and enable Chore App notifications.");
                });
                return;
              }
              const currentProfile = activeProfileRef.current;
              if (!currentProfile) return;
              syncNotificationRegistration(currentProfile).catch((error) => {
                console.error("[notifications] manual retry failed", error);
                Alert.alert("Notifications Still Offline", "Check your connection and try again.");
              });
            }}
          >
            <Text style={styles.notificationBannerButtonText}>
              {notificationIssue === "permission" ? "Enable" : "Retry"}
            </Text>
          </TouchableOpacity>
        </View>
      )}
      {!!familyDataError && (
        <View style={styles.dataErrorBanner}>
          <Text style={styles.dataErrorBannerText}>
            {familyDataError} Live updates will retry automatically.
          </Text>
        </View>
      )}
      <View style={styles.content}>
        {isParentWebPortal ? (
          <ParentWebPortal
            activeTab={activeTab}
            chores={chores}
            familyMembers={familyMembers}
            onSignOut={handleSignOut}
            onTabChange={setActiveTab}
            profile={profile}
          >
            {content}
          </ParentWebPortal>
        ) : content}
      </View>

      {!isParentWebPortal && <View style={styles.navBar}>
        {profile.role === "child" ? (
          <>
            <NavBtn label="Today" icon="home" active={activeTab === "Today"} onPress={() => setActiveTab("Today")} />
            <NavBtn label="Week" icon="calendar" active={activeTab === "Week"} onPress={() => setActiveTab("Week")} />
            <NavBtn label="Plan" icon="list" active={activeTab === "Planner"} onPress={() => setActiveTab("Planner")} />
            <NavBtn label="Store" icon="gift" active={activeTab === "Store"} onPress={() => setActiveTab("Store")} />
          </>
        ) : (
          <>
            <NavBtn label="Review" icon="checkmark-done" badge={reviewCount} active={activeTab === "Review"} onPress={() => setActiveTab("Review")} />
            <NavBtn label="Assign" icon="add-circle" active={activeTab === "Assign"} onPress={() => setActiveTab("Assign")} />
            <NavBtn label="Plan" icon="calendar" active={activeTab === "Planner"} onPress={() => setActiveTab("Planner")} />
            <NavBtn label="Store" icon="gift" active={activeTab === "Store"} onPress={() => setActiveTab("Store")} />
            <NavBtn label="Family" icon="people" active={activeTab === "Family"} onPress={() => setActiveTab("Family")} />
          </>
        )}
      </View>}

      <ChoreDetailModal 
        visible={!!liveSelectedChore}
        chore={liveSelectedChore}
        profile={profile}
        onClose={() => setSelectedChore(null)}
        onUploadProof={onUploadProof}
        onApprove={onApprove}
        onRedo={onRedo}
        onDecline={onDeclineExtra}
        uploading={uploading}
        deciding={decidingChoreId === liveSelectedChore?.id}
      />
      {profile.role === "child" ? (
        <AccountSheet
          visible={accountSheetOpen}
          profile={profile}
          onClose={() => setAccountSheetOpen(false)}
          onSignOut={handleSignOut}
        />
      ) : null}
      {profile.role === "child" ? (
        <ExtraChoreSheet
          visible={extraSheetOpen}
          onClose={() => setExtraSheetOpen(false)}
          onSubmit={submitExtraChore}
          submitting={uploading}
        />
      ) : null}
    </SafeAreaView>
  );
}

export default function App() {
  const [fontsLoaded, fontError] = useFonts({
    Fredoka_600SemiBold,
    Fredoka_700Bold,
    Nunito_600SemiBold,
    Nunito_700Bold,
    Nunito_800ExtraBold,
  });

  // If a font fails to load, fall back to system fonts rather than blocking the app.
  if (!fontsLoaded && !fontError) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color={colors.primary} />
      </View>
    );
  }

  return (
    <SafeAreaProvider>
      <AppErrorBoundary>
        <AppContent />
      </AppErrorBoundary>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.ground },
  content: { flex: 1 },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: colors.ground },
  profileErrorState: { flex: 1, justifyContent: 'center', paddingHorizontal: 28 },
  profileErrorTitle: { fontSize: 24, fontFamily: fonts.display, color: colors.ink, textAlign: 'center' },
  profileErrorText: { marginTop: 12, fontSize: 15, lineHeight: 22, color: '#475569', textAlign: 'center' },
  profileErrorDetail: { marginTop: 10, fontSize: 12, lineHeight: 18, color: '#94A3B8', textAlign: 'center' },
  profileRetryBtn: { marginTop: 24, borderRadius: 16, backgroundColor: colors.primary, paddingVertical: 15, alignItems: 'center' },
  profileRetryBtnText: { color: colors.white, fontSize: 17, fontFamily: fonts.displayBold },
  profileSignOutBtn: { marginTop: 12, paddingVertical: 12, alignItems: 'center' },
  profileSignOutBtnText: { color: '#475569', fontSize: 15, fontWeight: '600' },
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
  notificationBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: '#FEF3C7',
    borderBottomWidth: 1,
    borderBottomColor: '#F59E0B',
    paddingVertical: 9,
    paddingHorizontal: 14,
  },
  notificationBannerText: { flex: 1, color: '#78350F', fontSize: 12, lineHeight: 17, fontWeight: '600' },
  notificationBannerButton: { borderRadius: 8, backgroundColor: '#92400E', paddingVertical: 7, paddingHorizontal: 12 },
  notificationBannerButtonText: { color: '#FFF', fontSize: 12, fontWeight: '700' },
  dataErrorBanner: {
    backgroundColor: '#FEE2E2',
    borderBottomWidth: 1,
    borderBottomColor: '#FCA5A5',
    paddingHorizontal: 16,
    paddingVertical: 9,
  },
  dataErrorBannerText: { color: '#991B1B', fontSize: 12, fontWeight: '600', textAlign: 'center' },
});
