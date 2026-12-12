import { getApp } from "@react-native-firebase/app";
import { auth } from "../firebase";
import { firebaseEmulatorHost, shouldUseFirebaseEmulators } from "./firebaseEmulatorConfig";

const DEFAULT_REGION = process.env.EXPO_PUBLIC_FIREBASE_FUNCTIONS_REGION || "us-central1";

type CallableErrorPayload = {
  error?: {
    status?: string;
    message?: string;
    details?: unknown;
  };
};

type CreateFamilyParams = {
  displayName: string;
  pushToken?: string | null;
};

type CreateFamilyResult = {
  familyCode: string;
};

type CreateInviteParams = {
  role?: "parent" | "child";
  familyCode?: string;
  ttlHours?: number;
  uses?: number;
};

type CreateInviteResult = {
  code: string;
};

type JoinWithInviteParams = {
  displayName: string;
  code: string;
  pushToken?: string | null;
};

type JoinWithInviteResult = {
  familyCode: string;
  role: "parent" | "child";
};

type MigrateFamilyPrivateDataResult = {
  migrated: number;
};

type RepairMyMembershipResult = {
  uid: string;
  displayName: string;
  familyCode: string;
  role: "parent" | "child";
  points?: number;
  [key: string]: unknown;
};

export type PushDeliveryResult = {
  attempted: number;
  accepted: number;
  failed: number;
};

function getCallableUrl(functionName: string) {
  const projectId = getApp().options.projectId;
  if (!projectId) {
    throw new Error("Missing Firebase projectId.");
  }

  if (shouldUseFirebaseEmulators) {
    return `http://${firebaseEmulatorHost}:5001/${projectId}/${DEFAULT_REGION}/${functionName}`;
  }

  return `https://${DEFAULT_REGION}-${projectId}.cloudfunctions.net/${functionName}`;
}

async function callPublicCallable<T>(functionName: string, data?: Record<string, unknown>): Promise<T> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error("You must be signed in.");
  }

  const idToken = await currentUser.getIdToken(true);
  const response = await fetch(getCallableUrl(functionName), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ data: data || {} }),
  });

  const responseText = await response.text();
  let payload: CallableErrorPayload & { result?: T; data?: T };

  try {
    payload = JSON.parse(responseText) as CallableErrorPayload & {
      result?: T;
      data?: T;
    };
  } catch {
    const error = new Error(
      `Callable ${functionName} returned a non-JSON response (${response.status}). ` +
        "Check the Firebase Functions emulator or deployment configuration."
    ) as Error & { code?: string; details?: unknown };
    error.code = String(response.status);
    error.details = {
      contentType: response.headers.get("content-type") || "unknown",
    };
    throw error;
  }

  if (!response.ok || payload.error) {
    const message =
      payload.error?.message ||
      `Callable ${functionName} failed with status ${response.status}.`;
    const error = new Error(message) as Error & {
      code?: string;
      details?: unknown;
    };
    error.code = payload.error?.status || String(response.status);
    error.details = payload.error?.details;
    throw error;
  }

  if (payload.result !== undefined) {
    return payload.result;
  }

  if (payload.data !== undefined) {
    return payload.data;
  }

  throw new Error(`Callable ${functionName} returned no result.`);
}

export function createFamily(params: CreateFamilyParams) {
  return callPublicCallable<CreateFamilyResult>("createFamilyApi", params);
}

export function createInvite(params: CreateInviteParams = {}) {
  return callPublicCallable<CreateInviteResult>("createInviteApi", params);
}

export function joinWithInvite(params: JoinWithInviteParams) {
  return callPublicCallable<JoinWithInviteResult>("joinWithInviteApi", params);
}

export function migrateFamilyPrivateData() {
  return callPublicCallable<MigrateFamilyPrivateDataResult>("migrateFamilyPrivateDataApi");
}

export function repairMyMembership() {
  return callPublicCallable<RepairMyMembershipResult>("repairMyMembershipApi");
}

export type RemoveFamilyMemberResult = {
  removed: boolean;
  displayName: string;
  chores: number;
  bountiesReopened: number;
  schedules: number;
  routines: number;
  rewardRequests: number;
};

export function removeFamilyMember(memberUid: string) {
  return callPublicCallable<RemoveFamilyMemberResult>("removeFamilyMemberApi", { memberUid });
}

export function notifyChoreSubmitted(choreId: string) {
  return callPublicCallable<PushDeliveryResult>("notifyChoreSubmittedApi", { choreId });
}

export function notifyChoreDecision(choreId: string, consistencyBonus = 0) {
  return callPublicCallable<PushDeliveryResult>("notifyChoreDecisionApi", {
    choreId,
    consistencyBonus,
  });
}

export function notifyChoreAssigned(choreId: string) {
  return callPublicCallable<PushDeliveryResult>("notifyChoreAssignedApi", { choreId });
}

export function sendChoreReminders(choreIds: string[]) {
  return callPublicCallable<PushDeliveryResult>("sendChoreRemindersApi", { choreIds });
}

export type ExtraChoreOption = {
  templateId: string;
  title: string;
  points: number;
};

export type ExtraChoreOptionsResult = {
  allowed: boolean;
  dailyLimit: number;
  usedToday: number;
  options: ExtraChoreOption[];
};

export type SubmitExtraChoreParams = {
  templateId?: string;
  title?: string;
  note?: string;
};

export type SubmitExtraChoreResult = {
  choreId: string;
  title: string;
  points: number;
  needsPoints: boolean;
};

const deviceTimeZone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
  } catch {
    return undefined;
  }
};

export function getExtraChoreOptions() {
  return callPublicCallable<ExtraChoreOptionsResult>("getExtraChoreOptionsApi", {
    timeZone: deviceTimeZone(),
  });
}

export function submitExtraChore(params: SubmitExtraChoreParams) {
  return callPublicCallable<SubmitExtraChoreResult>("submitExtraChoreApi", {
    ...params,
    timeZone: deviceTimeZone(),
  });
}
