import type { UserPreferences } from "./api";

export const DEFAULT_USER_PREFERENCES: Required<UserPreferences> = {
  show_tips_on_startup: true,
};

/** Resolve startup tips behavior; missing or legacy preferences default on. */
export function showTipsOnStartup(preferences?: UserPreferences | null): boolean {
  return preferences?.show_tips_on_startup ?? true;
}
