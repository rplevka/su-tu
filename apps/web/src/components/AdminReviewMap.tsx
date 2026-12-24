import { useEffect, useRef, useState } from "react";
import * as maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { resolveMapStyle } from "../lib/mapProviders";
import { useI18n } from "../i18n/LanguageContext";

type AdminReviewMapProps = {
  /** Original suggested position of the staging point. */
  lat: number;
  lon: number;
  /** Currently chosen position; differs from lat/lon after a map tap. */
  targetLat: number;
  targetLon: number;
  label: string;
  onPick: (lat: number, lon: number) => void;
};

const CZ_CENTER: [number, number] = [15.5, 49.8];

/** MapLibre review map: tap to move the selected staging point. */
export function AdminReviewMap({
  lat,
  lon,
  targetLat,
  targetLon,
  label,
  onPick,
}: AdminReviewMapProps) {
  const { t } = useI18n();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const targetMarkerRef = useRef<maplibregl.Marker | null>(null);
  const originalMarkerRef = useRef<maplibregl.Marker | null>(null);
  const onPickRef = useRef(onPick);
  const [mapError, setMapError] = useState(false);

  useEffect(() => {
    onPickRef.current = onPick;
  }, [onPick]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || mapRef.current) return;
    let map: maplibregl.Map;
    try {
      map = new maplibregl.Map({
        container,
        style: resolveMapStyle(),
        center: CZ_CENTER,
        zoom: 7,
      });
    } catch {
      setMapError(true);
      return;
    }
    map.addControl(new maplibregl.NavigationControl(), "top-right");
    map.addControl(new maplibregl.FullscreenControl(), "top-right");
    map.on("click", (event) => {
      onPickRef.current(event.lngLat.lat, event.lngLat.lng);
    });
    mapRef.current = map;

    const resize = new ResizeObserver(() => map.resize());
    resize.observe(container);

    return () => {
      resize.disconnect();
      map.remove();
      mapRef.current = null;
      targetMarkerRef.current = null;
      originalMarkerRef.current = null;
    };
  }, []);

  // Re-center only when a different staging point is selected, not on map taps.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.flyTo({ center: [lon, lat], zoom: 15, essential: true });
  }, [lat, lon]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (!targetMarkerRef.current) {
      targetMarkerRef.current = new maplibregl.Marker({ color: "#b91c1c" });
    }
    targetMarkerRef.current.setLngLat([targetLon, targetLat]).addTo(map);
  }, [targetLat, targetLon]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const moved = Math.abs(targetLat - lat) > 1e-9 || Math.abs(targetLon - lon) > 1e-9;
    if (moved) {
      if (!originalMarkerRef.current) {
        originalMarkerRef.current = new maplibregl.Marker({ color: "#64748b" });
      }
      originalMarkerRef.current.setLngLat([lon, lat]).addTo(map);
    } else if (originalMarkerRef.current) {
      originalMarkerRef.current.remove();
      originalMarkerRef.current = null;
    }
  }, [lat, lon, targetLat, targetLon]);

  return (
    <>
      <p className="admin-group__hint admin-review-map__hint" role={mapError ? "status" : undefined}>
        {t(mapError ? "admin.reviewMapUnavailable" : "admin.reviewMapHint")}
      </p>
      <div
        ref={containerRef}
        className="admin-review-map"
        data-testid="admin-review-map"
        aria-label={`${t("admin.reviewMapHint")} ${label}`}
        hidden={mapError}
      />
    </>
  );
}
