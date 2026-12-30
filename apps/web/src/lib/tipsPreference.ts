export const SHOW_TIPS_STORAGE_KEY = "show_tips_on_startup";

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
