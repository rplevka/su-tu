export const PERMISSIONS_ONBOARDING_SEEN_KEY = "permissions_onboarding_seen_v1";

export type PermissionId = "location" | "notifications" | "camera";
export type PermissionStatus = "granted" | "denied" | "undetermined";
export type PermissionAction = "grant" | "settings" | "none";
export type PermissionRowState = "granted" | "missing" | "blocked";

export type PermissionInfo = {
  granted: boolean;
  canAskAgain: boolean;
  status: PermissionStatus;
};

export type PermissionStatuses = Record<PermissionId, PermissionInfo>;

export type PermissionResponseLike = {
  granted?: boolean;
  canAskAgain?: boolean;
  status?: string;
} | null | undefined;

/** Normalize an Expo permission response into the app's compact shape. */
export function normalizePermissionInfo(response: PermissionResponseLike): PermissionInfo {
  const granted = response?.granted === true;
  const canAskAgain = response?.canAskAgain !== false;
  const rawStatus = response?.status;
  const status: PermissionStatus =
    rawStatus === "granted" || rawStatus === "denied" || rawStatus === "undetermined"
      ? rawStatus
      : granted
        ? "granted"
        : "undetermined";
  return { granted, canAskAgain, status };
}

type StoreLike = {
  getItemAsync?: (key: string) => Promise<string | null>;
  setItemAsync?: (key: string, value: string) => Promise<void>;
};

function getTestMockStore(): StoreLike | null {
  const g = globalThis as Record<string, unknown>;
  const a = g.expoSecureStoreMock as StoreLike | undefined;
  if (a && typeof a.getItemAsync === "function") return a;
  const b = g.__expoSecureStoreMock as StoreLike | undefined;
  if (b && typeof b.getItemAsync === "function") return b;
  return null;
}

async function getStore(): Promise<StoreLike | null> {
  const mock = getTestMockStore();
  if (mock) return mock;
  try {
    const mod = (await import("expo-secure-store")) as unknown as StoreLike;
    if (typeof mod.getItemAsync === "function") return mod;
  } catch {
    // no SecureStore in node tests - fall through
  }
  return null;
}

/** Action offered for a permission row: request while askable, else settings. */
export function permissionAction(info: PermissionInfo): PermissionAction {
  if (info.granted) return "none";
  return info.canAskAgain ? "grant" : "settings";
}

/** Display state for a permission row. */
export function permissionRowState(info: PermissionInfo): PermissionRowState {
  if (info.granted) return "granted";
  return info.canAskAgain ? "missing" : "blocked";
}

/** Startup auto-open only cares about Location and Notifications, never Camera. */
export function missingRequiredPermissions(
  statuses: PermissionStatuses,
): PermissionId[] {
  const missing: PermissionId[] = [];
  if (!statuses.location.granted) missing.push("location");
  if (!statuses.notifications.granted) missing.push("notifications");
  return missing;
}

/** Show onboarding on first launch or whenever a required permission is missing. */
export function shouldAutoOpenPermissionsDialog(input: {
  seen: boolean;
  statuses: PermissionStatuses;
}): boolean {
  return !input.seen || missingRequiredPermissions(input.statuses).length > 0;
}

/** Best-effort read of the local first-launch permissions onboarding flag. */
export async function loadPermissionsOnboardingSeen(): Promise<boolean> {
  try {
    const store = await getStore();
    const raw = await store?.getItemAsync?.(PERMISSIONS_ONBOARDING_SEEN_KEY);
    return raw === "true";
  } catch {
    return false;
  }
}

/** Best-effort persist of the local first-launch permissions onboarding flag. */
export async function persistPermissionsOnboardingSeen(): Promise<void> {
  try {
    const store = await getStore();
    await store?.setItemAsync?.(PERMISSIONS_ONBOARDING_SEEN_KEY, "true");
  } catch {
    // best effort only
  }
}
