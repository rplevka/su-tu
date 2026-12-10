/**
 * Mobile location hook per 9.3 + 9.2. Mirrors web useGeolocation.
 * Uses expo-location foreground permission with rationale.
 * No background tracking. Accuracy is exposed for display.
 */

import { useCallback, useState } from "react";
import * as Location from "expo-location";
import { t as translate } from "@su-tu/shared";
import { DETECT_MOCK_LOCATION, effectiveIsMock } from "../lib/features";
import { getInitialLocale } from "../lib/locale";

export type MobilePosition = {
  lat: number;
  lon: number;
  accuracy: number | null;
  timestamp: number;
  is_mock: boolean;
  speed_mps: number | null;
};

export const LOCATION_RATIONALE =
  "Location is used to show your position and measure distance to nearby confluences and springs. No background tracking.";

export function useLocation() {
  const [position, setPosition] = useState<MobilePosition | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [permission, setPermission] = useState<string | null>(null);

  const locate = useCallback(async () => {
    const locale = getInitialLocale();
    setLoading(true);
    setError(null);
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      setPermission(status);
      if (status !== "granted") {
        setError(translate(locale, "geo.permissionDenied"));
        setLoading(false);
        return;
      }
      const fix = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.High,
      });
      setPosition({
        lat: fix.coords.latitude,
        lon: fix.coords.longitude,
        accuracy: fix.coords.accuracy ?? null,
        timestamp: fix.timestamp,
        is_mock: effectiveIsMock(fix.mocked ?? false, DETECT_MOCK_LOCATION),
        speed_mps: fix.coords.speed ?? null,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : translate(locale, "geo.failed"));
    } finally {
      setLoading(false);
    }
  }, []);

  const clear = useCallback(() => {
    setPosition(null);
    setError(null);
  }, []);

  return { position, error, loading, locate, clear, permission, rationale: LOCATION_RATIONALE };
}
