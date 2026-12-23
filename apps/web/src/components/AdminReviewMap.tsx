import { useEffect, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { resolveMapStyle } from "../lib/mapProviders";
import { useI18n } from "../i18n/LanguageContext";

type AdminReviewMapProps = {
  lat: number;
  lon: number;
  label: string;
};

const CZ_CENTER: [number, number] = [15.5, 49.8];

/** Read-only MapLibre preview for reviewing one staging point. */
export function AdminReviewMap({ lat, lon, label }: AdminReviewMapProps) {
  const { t } = useI18n();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markerRef = useRef<maplibregl.Marker | null>(null);
  const [mapError, setMapError] = useState(false);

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
    mapRef.current = map;

    const resize = new ResizeObserver(() => map.resize());
    resize.observe(container);

    return () => {
      resize.disconnect();
      map.remove();
      mapRef.current = null;
      markerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (!markerRef.current) {
      markerRef.current = new maplibregl.Marker({ color: "#b91c1c" });
    }
    markerRef.current.setLngLat([lon, lat]).addTo(map);
    map.flyTo({ center: [lon, lat], zoom: 15, essential: true });
  }, [lat, lon]);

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
