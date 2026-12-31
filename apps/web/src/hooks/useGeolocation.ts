import { useCallback, useEffect, useRef, useState } from "react";
import { t as translate, detectLocale } from "@su-tu/shared";
import { geoErrorKey } from "../lib/errors";

export type GeoPosition = {
  lat: number;
  lon: number;
  accuracy: number;
  timestamp: number;
  is_mock: boolean;
  speed_mps: number | null;
};

function positionFromGeolocation(pos: GeolocationPosition): GeoPosition {
  const rawSpeed = pos.coords.speed;
  return {
    lat: pos.coords.latitude,
    lon: pos.coords.longitude,
    accuracy: pos.coords.accuracy,
    timestamp: pos.timestamp,
    is_mock: false,
    speed_mps: typeof rawSpeed === "number" && Number.isFinite(rawSpeed) ? rawSpeed : null,
  };
}

export function useGeolocation() {
  const [position, setPosition] = useState<GeoPosition | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const watchIdRef = useRef<number | null>(null);
  const requestIdRef = useRef(0);

  const stopWatch = useCallback(() => {
    if (
      watchIdRef.current != null &&
      typeof navigator !== "undefined" &&
      navigator.geolocation
    ) {
      navigator.geolocation.clearWatch(watchIdRef.current);
    }
    watchIdRef.current = null;
  }, []);

  useEffect(() => {
    return () => {
      requestIdRef.current += 1;
      stopWatch();
    };
  }, [stopWatch]);

  const locate = useCallback(() => {
    let locale: "cs" | "en" =
      typeof navigator !== "undefined" ? detectLocale(navigator.language) : "cs";
    try {
      const stored =
        typeof localStorage !== "undefined"
          ? localStorage.getItem("su-tu-lang")
          : null;
      if (stored === "cs" || stored === "en") locale = stored;
    } catch {
      // ignore
    }
    if (!navigator.geolocation) {
      setError(translate(locale, "geo.notSupported"));
      return;
    }
    const seq = requestIdRef.current + 1;
    requestIdRef.current = seq;
    stopWatch();
    setLoading(true);
    setError(null);
    setErrorCode(null);
    const onError = (err: GeolocationPositionError) => {
      if (seq !== requestIdRef.current) return;
      setError(translate(locale, geoErrorKey(err.code)));
      setErrorCode(err.code);
      setLoading(false);
    };
    const options: PositionOptions = {
      enableHighAccuracy: true,
      timeout: 10000,
      maximumAge: 0,
    };
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (seq !== requestIdRef.current) return;
        setPosition(positionFromGeolocation(pos));
        setLoading(false);
        if (typeof navigator.geolocation.watchPosition !== "function") return;
        const watchId = navigator.geolocation.watchPosition(
          (next) => {
            if (seq !== requestIdRef.current) return;
            setPosition(positionFromGeolocation(next));
            setError(null);
            setErrorCode(null);
          },
          (err) => {
            if (seq !== requestIdRef.current) return;
            setError(translate(locale, geoErrorKey(err.code)));
            setErrorCode(err.code);
          },
          options,
        );
        if (seq !== requestIdRef.current) {
          navigator.geolocation.clearWatch(watchId);
          return;
        }
        watchIdRef.current = watchId;
      },
      onError,
      options,
    );
  }, [stopWatch]);

  const clear = useCallback(() => {
    requestIdRef.current += 1;
    stopWatch();
    setPosition(null);
    setError(null);
    setErrorCode(null);
  }, [stopWatch]);

  return { position, error, errorCode, loading, locate, clear };
}
