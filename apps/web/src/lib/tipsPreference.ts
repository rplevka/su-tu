export const SHOW_TIPS_STORAGE_KEY = "show_tips_on_startup";
export const SHOW_TIPS_PENDING_SYNC_KEY = "show_tips_on_startup_pending";

export type ShowTipsResolutionInput = {
  authed: boolean;
  meLoaded: boolean;
  accountValue?: boolean;
  pendingSync: boolean;
  localValue: boolean;
};

/** Parse a stored local preference with a default of true. */
export function parseShowTipsPreference(raw: unknown, fallback = true): boolean {
  if (raw === "false" || raw === "0" || raw === false) return false;
  if (raw === "true" || raw === "1" || raw === true) return true;
  return fallback;
}

/** Read the device-local startup tips preference. Missing or broken storage defaults true. */
export function loadLocalShowTips(): boolean {
  try {
    if (typeof localStorage === "undefined") return true;
    return parseShowTipsPreference(localStorage.getItem(SHOW_TIPS_STORAGE_KEY));
  } catch {
    return true;
  }
}

/** Persist the device-local startup tips preference. Best effort only. */
export function persistLocalShowTips(enabled: boolean): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(SHOW_TIPS_STORAGE_KEY, enabled ? "true" : "false");
  } catch {
    // ignore storage failures
  }
}

/** True when a local change still needs to reach the signed-in account. */
export function loadLocalShowTipsPendingSync(): boolean {
  try {
    if (typeof localStorage === "undefined") return false;
    return localStorage.getItem(SHOW_TIPS_PENDING_SYNC_KEY) === "true";
  } catch {
    return false;
  }
}

/** Persist whether a local startup tips change still needs account sync. */
export function persistLocalShowTipsPendingSync(pending: boolean): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(SHOW_TIPS_PENDING_SYNC_KEY, pending ? "true" : "false");
  } catch {
    // ignore storage failures
  }
}

/**
 * Resolve startup tips precedence: pending local override wins until synced,
 * then loaded account preference wins with missing preference defaulting true,
 * and guests or failed account loads fall back to device-local state.
 */
export function resolveShowTipsPreference({
  authed,
  meLoaded,
  accountValue,
  pendingSync,
  localValue,
}: ShowTipsResolutionInput): boolean {
  if (pendingSync) return localValue;
  if (!authed || !meLoaded) return localValue;
  return resolveAccountValue(accountValue);
}

function resolveAccountValue(accountValue: boolean | undefined): boolean {
  return typeof accountValue === "boolean" ? accountValue : true;
}
