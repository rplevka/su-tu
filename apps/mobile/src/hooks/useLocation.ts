/**
 * Mobile location hook per 9.3 + 9.2. Mirrors web useGeolocation.
 * Uses expo-location foreground permission with rationale.
 * No background tracking. Accuracy is exposed for display.
 */

import { useCallback, useEffect, useRef, useState } from "react";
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

function positionFromFix(fix: Location.LocationObject): MobilePosition {
  return {
    lat: fix.coords.latitude,
    lon: fix.coords.longitude,
    accuracy: fix.coords.accuracy ?? null,
    timestamp: fix.timestamp,
    is_mock: effectiveIsMock(fix.mocked ?? false, DETECT_MOCK_LOCATION),
    speed_mps: fix.coords.speed ?? null,
  };
}

export function useLocation() {
  const [position, setPosition] = useState<MobilePosition | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [permission, setPermission] = useState<string | null>(null);
  const watchRef = useRef<Location.LocationSubscription | null>(null);
  const requestIdRef = useRef(0);

  const stopWatch = useCallback(() => {
    watchRef.current?.remove();
    watchRef.current = null;
  }, []);

  useEffect(() => {
    return () => {
      requestIdRef.current += 1;
      stopWatch();
    };
  }, [stopWatch]);

  const locate = useCallback(async () => {
    const locale = getInitialLocale();
    const seq = requestIdRef.current + 1;
    requestIdRef.current = seq;
    stopWatch();
    setLoading(true);
    setError(null);
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      setPermission(status);
      if (seq !== requestIdRef.current) return;
      if (status !== "granted") {
        setError(translate(locale, "geo.permissionDenied"));
        return;
      }
      const fix = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.High,
      });
      if (seq !== requestIdRef.current) return;
      setPosition(positionFromFix(fix));
      // Keep the foreground pin following movement with a single active watch.
      void Location.watchPositionAsync(
        {
          accuracy: Location.Accuracy.High,
          timeInterval: 1000,
          distanceInterval: 2,
        },
        (next) => {
          if (seq !== requestIdRef.current) return;
          setPosition(positionFromFix(next));
          setError(null);
        },
      )
        .then((subscription) => {
          if (seq !== requestIdRef.current) {
            subscription.remove();
            return;
          }
          watchRef.current = subscription;
        })
        .catch((e) => {
          if (seq === requestIdRef.current) {
            setError(e instanceof Error ? e.message : translate(locale, "geo.failed"));
          }
        });
    } catch (e) {
      if (seq === requestIdRef.current) {
        setError(e instanceof Error ? e.message : translate(locale, "geo.failed"));
      }
    } finally {
      if (seq === requestIdRef.current) setLoading(false);
    }
  }, [stopWatch]);

  const clear = useCallback(() => {
    requestIdRef.current += 1;
    stopWatch();
    setPosition(null);
    setError(null);
  }, [stopWatch]);

  return { position, error, loading, locate, clear, permission, rationale: LOCATION_RATIONALE };
}
