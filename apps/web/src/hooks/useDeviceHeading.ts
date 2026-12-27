import { useCallback, useEffect, useRef, useState } from "react";
import { createHeadingSmoother, normalizeHeading } from "../lib/heading";

type DeviceOrientationWithCompass = DeviceOrientationEvent & {
  webkitCompassHeading?: number;
  absolute?: boolean;
};

export function useDeviceHeading() {
  const [heading, setHeading] = useState<number | null>(null);
  const smootherRef = useRef(createHeadingSmoother());
  const lastUpdateRef = useRef(0);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.addEventListener !== "function") {
      return;
    }

    const handle = (event: Event) => {
      const orientation = event as DeviceOrientationWithCompass;
      let raw: number | null = null;
      if (
        typeof orientation.webkitCompassHeading === "number" &&
        Number.isFinite(orientation.webkitCompassHeading) &&
        orientation.webkitCompassHeading >= 0
      ) {
        raw = orientation.webkitCompassHeading;
      } else if (
        typeof orientation.alpha === "number" &&
        Number.isFinite(orientation.alpha) &&
        (event.type === "deviceorientationabsolute" || orientation.absolute === true)
      ) {
        raw = 360 - orientation.alpha;
      }
      if (raw == null) return;
      const now = Date.now();
      if (now - lastUpdateRef.current < 80) return;
      lastUpdateRef.current = now;
      setHeading(normalizeHeading(smootherRef.current.push(raw, now)));
    };

    window.addEventListener("deviceorientationabsolute", handle as EventListener);
    window.addEventListener("deviceorientation", handle as EventListener);
    return () => {
      window.removeEventListener("deviceorientationabsolute", handle as EventListener);
      window.removeEventListener("deviceorientation", handle as EventListener);
    };
  }, []);

  const requestPermission = useCallback(async (): Promise<boolean> => {
    if (typeof window === "undefined") return true;
    const ctor = (
      window as unknown as {
        DeviceOrientationEvent?: { requestPermission?: () => Promise<string> };
      }
    ).DeviceOrientationEvent;
    if (ctor && typeof ctor.requestPermission === "function") {
      try {
        return (await ctor.requestPermission()) === "granted";
      } catch {
        return false;
      }
    }
    return true;
  }, []);

  return { heading, requestPermission };
}
