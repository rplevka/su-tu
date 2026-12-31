export const PERMISSIONS_ONBOARDING_SEEN_KEY = "permissions_onboarding_seen_v1";

/** Read the local first-visit permissions flag; missing/corrupt storage means false. */
export function loadPermissionsOnboardingSeen(): boolean {
  try {
    if (typeof localStorage === "undefined") return false;
    return localStorage.getItem(PERMISSIONS_ONBOARDING_SEEN_KEY) === "true";
  } catch {
    return false;
  }
}

/** Best-effort persist of the local first-visit permissions flag. */
export function persistPermissionsOnboardingSeen(): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(PERMISSIONS_ONBOARDING_SEEN_KEY, "true");
  } catch {
    // best effort only
  }
}

export type StartupTipsGate = {
  tipsReady: boolean;
  handled: boolean;
  geoPermissionOpen: boolean;
  geoLoading: boolean;
  geoStartupSettled: boolean;
};

/** Keep startup tips from stacking with geolocation guidance or racing its request. */
export function shouldOpenStartupTips(input: StartupTipsGate): boolean {
  return (
    input.tipsReady &&
    !input.handled &&
    !input.geoPermissionOpen &&
    !input.geoLoading &&
    input.geoStartupSettled
  );
}
