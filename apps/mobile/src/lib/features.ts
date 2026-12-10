/**
 * Feature flags.
 *
 * Expo inlines direct `process.env.EXPO_PUBLIC_*` reads at build time.
 * The production default is mock detection ON; the dev build sets
 * EXPO_PUBLIC_DETECT_MOCK_LOCATION=false.
 */

export function isMockDetectionEnabled(raw: string | undefined): boolean {
  return raw !== "false";
}

/** Server-side anti-cheat only sees a mock fix when the flag is on. */
export function effectiveIsMock(reported: boolean, enabled: boolean): boolean {
  return enabled && reported;
}

export const DETECT_MOCK_LOCATION = isMockDetectionEnabled(
  process.env.EXPO_PUBLIC_DETECT_MOCK_LOCATION,
);
