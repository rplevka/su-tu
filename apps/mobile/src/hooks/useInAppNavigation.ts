/**
 * In-app line-of-sight navigation session.
 * Uses the expo-location next watcher plus Android foreground service so
 * distance and direction keep updating on the lock screen. The foreground
 * service notification itself is re-posted with the current distance/arrow.
 * Compass heading comes from the background-safe SutuHeading sensor module,
 * so the arrow and relative azimuth update while the phone is rotated on the
 * lock screen even though activity-bound sensor watchers are paused.
 */

import { useEffect, useRef, useState } from "react";
import {
  Location as LocationNext,
  LocationProfile,
  type BackgroundSessionOptions,
  type Position,
  type PositionWatchError,
} from "expo-location/next";
import { t as translate, type Locale } from "@su-tu/shared";
import { createHeadingSmoother } from "../lib/heading";
import {
  getHeadingSensor,
  type HeadingSensorSubscription,
} from "../lib/headingSensor";
import type { NavigationFix, NavigationTarget } from "../lib/navigation";
import { navigationNotificationText, navigationStatus } from "../lib/navigation";
import type { Units } from "../lib/units";

export type UseInAppNavigationOptions = {
  target: NavigationTarget | null;
  initialPosition?: NavigationFix | null;
  locale: Locale;
  units: Units;
};

export type InAppNavigationState = {
  position: NavigationFix | null;
  error: string | null;
};

const NOTIFICATION_COLOR = 0x1e40af;
const NOTIFICATION_HEADING_THROTTLE_MS = 300;

export function useInAppNavigation({
  target,
  initialPosition = null,
  locale,
  units,
}: UseInAppNavigationOptions): InAppNavigationState {
  const [position, setPosition] = useState<NavigationFix | null>(null);
  const [error, setError] = useState<string | null>(null);
  const localeRef = useRef(locale);
  const unitsRef = useRef(units);
  const initialPositionRef = useRef(initialPosition);
  localeRef.current = locale;
  unitsRef.current = units;
  initialPositionRef.current = initialPosition;

  useEffect(() => {
    // Drop any foreground session persisted before an app restart.
    void LocationNext.stopBackgroundSession().catch(() => {});
  }, []);

  useEffect(() => {
    if (!target) {
      setPosition(null);
      setError(null);
      return;
    }

    let cancelled = false;
    let handle: ReturnType<typeof LocationNext.watchPosition> | null = null;
    let headingSub: HeadingSensorSubscription | null = null;
    let headingTimer: ReturnType<typeof setTimeout> | null = null;
    let notifyBusy = false;
    let pendingNotification: BackgroundSessionOptions | null = null;
    let notifyChain: Promise<void> = Promise.resolve();
    let latestFix: NavigationFix | null = initialPositionRef.current;
    let currentHeading: number | null = null;
    let lastNotificationKey = "";
    const smoother = createHeadingSmoother();
    const sensor = getHeadingSensor();

    const buildNotification = (
      fix: NavigationFix | null,
      heading: number | null,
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
      pendingNotification = options;
      if (notifyBusy) return;
      notifyBusy = true;
      notifyChain = (async () => {
        while (!cancelled && pendingNotification) {
          const next = pendingNotification;
          pendingNotification = null;
          try {
            await LocationNext.ensureBackgroundSessionStarted(next);
          } catch {
            // Best effort: HUD and line keep working if a notification update fails.
          }
        }
      })().finally(() => {
        notifyBusy = false;
      });
    };

    const syncNotification = () => {
      if (cancelled || !latestFix) return;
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
      if (cancelled || headingTimer) return;
      headingTimer = setTimeout(() => {
        headingTimer = null;
        syncNotification();
      }, NOTIFICATION_HEADING_THROTTLE_MS);
    };

    const initialFix = initialPositionRef.current;
    setPosition(initialFix);
    setError(null);

    async function start() {
      try {
        let permission = await LocationNext.getForegroundPermissions();
        if (!permission.granted && permission.canAskAgain) {
          permission = await LocationNext.requestForegroundPermissions();
        }
        if (cancelled) return;
        if (!permission.granted) {
          setError(translate(localeRef.current, "geo.permissionDenied"));
          return;
        }

        try {
          const notificationPermission =
            await LocationNext.getNotificationPermissions();
          if (
            !notificationPermission.granted &&
            notificationPermission.canAskAgain
          ) {
            await LocationNext.requestNotificationPermissions();
          }
        } catch {
          // The service still tracks background location without notifications.
        }
        if (cancelled) return;

        await LocationNext.ensureBackgroundSessionStarted(
          buildNotification(initialFix, null),
        );
        if (cancelled) {
          await LocationNext.stopBackgroundSession().catch(() => {});
          return;
        }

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
          }
        }

        handle = LocationNext.watchPosition({
          profile: LocationProfile.OTHER_NAVIGATION,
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
            setError(
              nextError.message || translate(localeRef.current, "geo.failed"),
            );
          },
        });
      } catch (e) {
        if (!cancelled) {
          setError(
            e instanceof Error
              ? e.message
              : translate(localeRef.current, "geo.failed"),
          );
        }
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
      try {
        sensor?.stop();
      } catch {
        // sensor cleanup is best effort
      }
      handle?.dispose();
      void notifyChain.finally(() => {
        void LocationNext.stopBackgroundSession().catch(() => {});
      });
    };
  }, [target]);

  return { position, error };
}
