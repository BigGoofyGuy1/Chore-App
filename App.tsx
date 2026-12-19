import React, { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Alert, Platform, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { useFonts, Fredoka_600SemiBold, Fredoka_700Bold } from "@expo-google-fonts/fredoka";
import { Nunito_600SemiBold, Nunito_700Bold, Nunito_800ExtraBold } from "@expo-google-fonts/nunito";

import { Chore, Profile } from "./src/types";
import { useAuthProfile } from "./src/hooks/useAuthProfile";
import { useFamilyData } from "./src/hooks/useFamilyData";
import { useChoreActions } from "./src/hooks/useChoreActions";
import { useInviteLink } from "./src/hooks/useInviteLink";
import { useNotificationRegistration } from "./src/hooks/useNotificationRegistration";
import { syncChoreReminders } from "./src/utils/choreReminders";
import { removeFamilyMember } from "./src/utils/callableFunctions";
import { AppTab, CHILD_TABS, homeTabFor, PARENT_TABS } from "./src/navigation/tabs";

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
import { TabBar } from "./src/components/TabBar";
import { ParentWebPortal } from "./src/components/ParentWebPortal";
import { AppErrorBoundary } from "./src/components/AppErrorBoundary";
import { UpdateBanner } from "./src/components/UpdateBanner";
import { colors, fonts } from "./src/theme";
import { errorMessage } from "./src/utils/errors";

function AppContent() {
  const [activeTab, setActiveTab] = useState<AppTab>("Today");
  const [selectedChore, setSelectedChore] = useState<Chore | null>(null);
  const [extraSheetOpen, setExtraSheetOpen] = useState(false);
  const [accountSheetOpen, setAccountSheetOpen] = useState(false);
  const { inviteCode, clearInviteCode } = useInviteLink();
  const {
    user,
    profile,
    loadingProfile,
    profileLoadError,
    saveProfile,
    handleSignOut,
    refreshVerification,
    retryProfile,
  } = useAuthProfile({
    onProfileReady: (p) => setActiveTab(homeTabFor(p)),
    onProfileCleared: () => setSelectedChore(null),
  });
  const notifications = useNotificationRegistration(profile, setActiveTab);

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
    if (!profile || profile.role !== "child") return;
    if (loadingData) return;
    syncChoreReminders(profile, chores, familySettings.reminderSettings).catch((e) => {
      console.error("Failed to sync chore reminders", e);
    });
  }, [profile, chores, familySettings, loadingData, notifications.syncVersion]);

  const handleRemoveMember = async (member: Profile) => {
    try {
      const result = await removeFamilyMember(member.uid);
      const name = result.displayName || member.displayName || "They";
      Alert.alert("Member Removed", `${name} is no longer in your family.`);
    } catch (e: unknown) {
      const message = errorMessage(e, "Unable to remove this member right now.");
      Alert.alert("Couldn't Remove Member", message);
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
          onRefresh={refreshVerification}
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
            onPress={retryProfile}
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
        <ProfileSetup
          user={user}
          onSave={(p) => {
            saveProfile(p);
            clearInviteCode();
          }}
          initialInviteCode={inviteCode}
        />
      </SafeAreaView>
    );
  }

  const renderContent = () => {
    switch (activeTab) {
      case "Today":
      case "Week": {
        const isToday = activeTab === "Today";
        const isChild = profile.role === "child";
        return (
          <ChildDashboard
            key={isToday ? "today" : "week"}
            profile={profile}
            chores={chores}
            rewards={rewards}
            familyMembers={familyMembers}
            routines={routines}
            routineCompletions={routineCompletions}
            calendarEvents={calendarEvents}
            scope={isToday ? "today" : "week"}
            onPressChore={setSelectedChore}
            onOpenPlanner={() => setActiveTab("Planner")}
            onOpenAccount={isToday && isChild ? () => setAccountSheetOpen(true) : undefined}
            extraChores={isToday ? extraChores : undefined}
            onOpenExtraChore={
              isToday && isChild && extrasAllowedFor(familySettings.extraChores, profile.uid)
                ? () => setExtraSheetOpen(true)
                : undefined
            }
          />
        );
      }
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
    }
  };

  const content = renderContent();
  const reviewCount = chores.filter((chore) => chore.status === "submitted").length;
  const isParentWebPortal = Platform.OS === "web" && profile.role === "parent";

  return (
    <SafeAreaView style={styles.root}>
      <StatusBar style="dark" />
      <UpdateBanner />
      {!!notifications.issue && (
        <View style={styles.notificationBanner}>
          <Text style={styles.notificationBannerText}>
            {notifications.issue === "permission"
              ? "Notifications are off. Chore alerts will not arrive."
              : "Notifications could not connect. Tap Retry to restore alerts."}
          </Text>
          <TouchableOpacity style={styles.notificationBannerButton} onPress={notifications.fixIssue}>
            <Text style={styles.notificationBannerButtonText}>
              {notifications.issue === "permission" ? "Enable" : "Retry"}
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

      {!isParentWebPortal && (
        <TabBar
          tabs={profile.role === "child" ? CHILD_TABS : PARENT_TABS}
          activeTab={activeTab}
          badges={{ Review: reviewCount }}
          onChange={setActiveTab}
        />
      )}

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
