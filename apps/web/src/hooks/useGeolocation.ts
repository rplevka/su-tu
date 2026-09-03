import { useCallback, useState } from "react";

export type GeoPosition = {
  lat: number;
  lon: number;
  accuracy: number;
  timestamp: number;
  is_mock: boolean;
  speed_mps: number | null;
};

export function useGeolocation() {
  const [position, setPosition] = useState<GeoPosition | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const locate = useCallback(() => {
    if (!navigator.geolocation) {
      setError("Geolocation not supported");
      return;
    }
    setLoading(true);
    setError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const rawSpeed = pos.coords.speed;
        setPosition({
          lat: pos.coords.latitude,
          lon: pos.coords.longitude,
          accuracy: pos.coords.accuracy,
          timestamp: pos.timestamp,
          is_mock: false,
          speed_mps:
            typeof rawSpeed === "number" && Number.isFinite(rawSpeed) ? rawSpeed : null,
        });
        setLoading(false);
      },
      (err) => {
        setError(err.message || "Failed to get location");
        setLoading(false);
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 },
    );
  }, []);

  const clear = useCallback(() => {
    setPosition(null);
    setError(null);
  }, []);

  return { position, error, loading, locate, clear };
}
