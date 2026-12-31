/**
 * In-app line-of-sight navigation session.
 * Uses the expo-location next watcher plus Android foreground service so
 * distance and direction keep updating on the lock screen. The foreground
 * service notification itself is re-posted with the current distance/arrow.
 * Compass heading comes from the background-safe SutuHeading sensor module,
 * so the arrow and relative azimuth update while the phone is rotated on the
 * lock screen even though activity-bound sensor watchers are paused.
 *
 * Expo Go on iOS has no custom native modules and no background location
 * session. The helper falls back to the classic expo-location foreground
 * watcher and compass so the HUD and line keep working while the app is open.
 */

import { useEffect, useRef, useState } from "react";
import { Platform } from "react-native";
import * as Location from "expo-location";
import type { BackgroundSessionOptions, Position, PositionWatchError } from "expo-location/next";
import { t as translate, type Locale } from "@su-tu/shared";
import { createHeadingSmoother } from "../lib/heading";
import { getHeadingSensor, type HeadingSensorSubscription } from "../lib/headingSensor";
import type { NavigationFix, NavigationTarget } from "../lib/navigation";
import { navigationNotificationText, navigationStatus } from "../lib/navigation";
import type { Units } from "../lib/units";

export type UseInAppNavigationOptions = {
  target: NavigationTarget | null;
  initialPosition?: NavigationFix | null;
  locale: Locale;
  units: Units;
  skipNotificationPermissionRequest?: boolean;
};

export type InAppNavigationState = {
  position: NavigationFix | null;
  error: string | null;
};

type LocationNextModule = typeof import("expo-location/next");

const NOTIFICATION_COLOR = 0x1e40af;
const NOTIFICATION_HEADING_THROTTLE_MS = 300;

export function useInAppNavigation({
  target,
  initialPosition = null,
  locale,
  units,
  skipNotificationPermissionRequest = false,
}: UseInAppNavigationOptions): InAppNavigationState {
  const [position, setPosition] = useState<NavigationFix | null>(null);
  const [error, setError] = useState<string | null>(null);
  const localeRef = useRef(locale);
  const unitsRef = useRef(units);
  const initialPositionRef = useRef(initialPosition);
  const skipNotificationPermissionRequestRef = useRef(skipNotificationPermissionRequest);
  localeRef.current = locale;
  unitsRef.current = units;
  initialPositionRef.current = initialPosition;
  skipNotificationPermissionRequestRef.current = skipNotificationPermissionRequest;

  useEffect(() => {
    let cancelled = false;
    // Drop any foreground session persisted before an app restart. The next
    // module may not exist in Expo Go; keep this best-effort.
    void (async () => {
      try {
        const nextLocation = await import("expo-location/next");
        if (!cancelled) {
          await nextLocation.Location.stopBackgroundSession().catch(() => {});
        }
      } catch {
        // Expo Go has no background session to clear.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!target) {
      setPosition(null);
      setError(null);
      return;
    }

    let cancelled = false;
    let locationNext: LocationNextModule | null = null;
    let handle: ReturnType<LocationNextModule["Location"]["watchPosition"]> | null = null;
    let classicPositionSub: Location.LocationSubscription | null = null;
    let classicHeadingSub: Location.LocationSubscription | null = null;
    let headingSub: HeadingSensorSubscription | null = null;
    let headingTimer: ReturnType<typeof setTimeout> | null = null;
    let notifyBusy = false;
    let backgroundSessionActive = false;
    let usingClassicPosition = false;
    let pendingNotification: BackgroundSessionOptions | null = null;
    let notifyChain: Promise<void> = Promise.resolve();
    let latestFix: NavigationFix | null = initialPositionRef.current;
    let currentHeading: number | null = null;
    let lastNotificationKey = "";
    const smoother = createHeadingSmoother();
    const sensor = getHeadingSensor();

    const buildNotification = (
      fix: NavigationFix | null,
      heading: number | null
    ): BackgroundSessionOptions => {
      const status = fix ? navigationStatus(fix, target, heading ?? 0) : null;
      const text = navigationNotificationText(target.name, status, unitsRef.current, {
        locating: translate(localeRef.current, "map.locating"),
        azimuth: (deg) => translate(localeRef.current, "map.azimuth", { deg }),
      });
      return {
        notificationTitle: text.title,
        notificationBody: text.body,
        notificationColor: NOTIFICATION_COLOR,
        stopOnTaskRemoved: true,
      };
    };

    const queueNotification = (options: BackgroundSessionOptions) => {
      if (!backgroundSessionActive || cancelled) return;
      pendingNotification = options;
      if (notifyBusy) return;
      notifyBusy = true;
      notifyChain = (async () => {
        while (!cancelled && pendingNotification) {
          const next = pendingNotification;
          pendingNotification = null;
          try {
            if (!locationNext) break;
            await locationNext.Location.ensureBackgroundSessionStarted(next);
          } catch {
            // Best effort: HUD and line keep working if a notification update fails.
            backgroundSessionActive = false;
            break;
          }
        }
      })().finally(() => {
        notifyBusy = false;
      });
    };

    const syncNotification = () => {
      if (cancelled || !latestFix || !backgroundSessionActive) return;
      const status = navigationStatus(latestFix, target, currentHeading ?? 0);
      const key = [
        status.arrow,
        Math.round(status.relativeDeg) % 360,
        Math.round(status.distanceM),
        target.id,
        localeRef.current,
        unitsRef.current,
      ].join("|");
      if (key === lastNotificationKey) return;
      lastNotificationKey = key;
      queueNotification(buildNotification(latestFix, currentHeading));
    };

    const scheduleHeadingNotification = () => {
      if (cancelled || !backgroundSessionActive || headingTimer) return;
      headingTimer = setTimeout(() => {
        headingTimer = null;
        syncNotification();
      }, NOTIFICATION_HEADING_THROTTLE_MS);
    };

    const startClassicHeading = () => {
      if (cancelled || classicHeadingSub) return;
      Location.watchHeadingAsync((value) => {
        if (cancelled) return;
        const raw = value.trueHeading >= 0 ? value.trueHeading : value.magHeading;
        if (!Number.isFinite(raw) || raw < 0) return;
        currentHeading = smoother.push(raw, Date.now());
        scheduleHeadingNotification();
      })
        .then((subscription) => {
          if (cancelled) subscription.remove();
          else classicHeadingSub = subscription;
        })
        .catch(() => {
          // Compass is optional; the blue dot and HUD still work without it.
        });
    };

    const reportGeoFailure = (cause: unknown) => {
      if (cancelled) return;
      setError(cause instanceof Error ? cause.message : translate(localeRef.current, "geo.failed"));
    };

    const startClassicPosition = () => {
      if (cancelled || classicPositionSub || usingClassicPosition) return;
      usingClassicPosition = true;
      try {
        Location.watchPositionAsync(
          {
            accuracy: Location.Accuracy.High,
            timeInterval: 1000,
            distanceInterval: 2,
          },
          (next) => {
            if (cancelled) return;
            const fix: NavigationFix = {
              lat: next.coords.latitude,
              lon: next.coords.longitude,
              accuracy: next.coords.accuracy ?? null,
            };
            latestFix = fix;
            setPosition(fix);
            setError(null);
            sensor?.setLocation?.(fix.lat, fix.lon);
            syncNotification();
          }
        )
          .then((subscription) => {
            if (cancelled) subscription.remove();
            else classicPositionSub = subscription;
          })
          .catch((e) => {
            usingClassicPosition = false;
            reportGeoFailure(e);
          });
      } catch (e) {
        usingClassicPosition = false;
        reportGeoFailure(e);
      }
    };

    const requestForegroundPermission = async (): Promise<boolean> => {
      if (locationNext) {
        try {
          let permission = await locationNext.Location.getForegroundPermissions();
          if (!permission.granted && permission.canAskAgain) {
            permission = await locationNext.Location.requestForegroundPermissions();
          }
          if (permission.granted) return true;
          if (!permission.canAskAgain) return false;
        } catch {
          // Fall back to the classic module below.
        }
      }
      try {
        let permission = await Location.getForegroundPermissionsAsync();
        if (permission.status !== "granted" && permission.canAskAgain) {
          permission = await Location.requestForegroundPermissionsAsync();
        }
        return permission.status === "granted";
      } catch {
        return false;
      }
    };

    const initialFix = initialPositionRef.current;
    setPosition(initialFix);
    setError(null);

    async function start() {
      try {
        locationNext = await import("expo-location/next");
      } catch {
        locationNext = null;
      }
      if (cancelled) return;

      const granted = await requestForegroundPermission();
      if (cancelled) return;
      if (!granted) {
        setError(translate(localeRef.current, "geo.permissionDenied"));
        return;
      }

      if (locationNext && Platform.OS === "android") {
        try {
          const notificationPermission = await locationNext.Location.getNotificationPermissions();
          if (
            !notificationPermission.granted &&
            notificationPermission.canAskAgain &&
            !skipNotificationPermissionRequestRef.current
          ) {
            await locationNext.Location.requestNotificationPermissions();
          }
        } catch {
          // The service still tracks background location without notifications.
        }
        if (cancelled) return;

        try {
          await locationNext.Location.ensureBackgroundSessionStarted(
            buildNotification(initialFix, null)
          );
          backgroundSessionActive = true;
        } catch {
          // Expo Go and foreground-only sessions have no background service.
          backgroundSessionActive = false;
        }
      }
      if (cancelled) return;

      if (sensor) {
        try {
          if (latestFix) sensor.setLocation?.(latestFix.lat, latestFix.lon);
          headingSub = sensor.addListener("headingChanged", (event) => {
            if (cancelled) return;
            const raw = Number(event?.heading);
            if (!Number.isFinite(raw) || raw < 0) return;
            currentHeading = smoother.push(raw, Date.now());
            scheduleHeadingNotification();
          });
          sensor.start();
        } catch {
          headingSub?.remove();
          headingSub = null;
          startClassicHeading();
        }
      } else {
        startClassicHeading();
      }

      if (locationNext) {
        try {
          const nextLocation = locationNext;
          handle = nextLocation.Location.watchPosition({
            profile: nextLocation.LocationProfile.OTHER_NAVIGATION,
            onPosition: (next: Position) => {
              if (cancelled) return;
              const fix: NavigationFix = {
                lat: next.coordinates.latitude,
                lon: next.coordinates.longitude,
                accuracy: next.horizontalAccuracy,
              };
              latestFix = fix;
              setPosition(fix);
              setError(null);
              sensor?.setLocation?.(fix.lat, fix.lon);
              syncNotification();
            },
            onError: (nextError: PositionWatchError) => {
              if (cancelled) return;
              if (!classicPositionSub) {
                try {
                  handle?.dispose();
                } catch {
                  // The handle may already be disposed after a native failure.
                }
                handle = null;
                backgroundSessionActive = false;
                startClassicPosition();
                return;
              }
              setError(nextError.message || translate(localeRef.current, "geo.failed"));
            },
          });
          if (usingClassicPosition) {
            try {
              handle.dispose();
            } catch {
              // The handle may already be disposed after a native failure.
            }
            handle = null;
          }
        } catch {
          startClassicPosition();
        }
      } else {
        startClassicPosition();
      }
    }

    void start();

    return () => {
      cancelled = true;
      if (headingTimer) {
        clearTimeout(headingTimer);
        headingTimer = null;
      }
      headingSub?.remove();
      classicHeadingSub?.remove();
      classicPositionSub?.remove();
      try {
        sensor?.stop();
      } catch {
        // sensor cleanup is best effort
      }
      handle?.dispose();
      void notifyChain.finally(() => {
        try {
          if (locationNext) {
            void locationNext.Location.stopBackgroundSession().catch(() => {});
          }
        } catch {
          // Expo Go has no background session to clean up.
        }
      });
    };
  }, [target]);

  return { position, error };
}
