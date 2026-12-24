import { useEffect, useRef, useState } from "react";
import * as maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import type { PoiFeature } from "../lib/api";
import { resolveMapStyle } from "../lib/mapProviders";
import { useI18n } from "../i18n/LanguageContext";

type AdminMovePinMapProps = {
  poi: PoiFeature | null;
  lat: number | null;
  lon: number | null;
  onPick: (lat: number, lon: number) => void;
};

const CZ_CENTER: [number, number] = [15.5, 49.8];

export function AdminMovePinMap({ poi, lat, lon, onPick }: AdminMovePinMapProps) {
  const { t } = useI18n();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const currentMarkerRef = useRef<maplibregl.Marker | null>(null);
  const targetMarkerRef = useRef<maplibregl.Marker | null>(null);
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
      currentMarkerRef.current = null;
      targetMarkerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !poi) return;
    const [poiLon, poiLat] = poi.geometry.coordinates;
    if (!currentMarkerRef.current) {
      currentMarkerRef.current = new maplibregl.Marker({ color: "#1e40af" });
    }
    currentMarkerRef.current.setLngLat([poiLon, poiLat]).addTo(map);
    map.flyTo({ center: [poiLon, poiLat], zoom: 15, essential: true });
  }, [poi]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || lat == null || lon == null) return;
    if (!targetMarkerRef.current) {
      targetMarkerRef.current = new maplibregl.Marker({ color: "#f59e0b" });
    }
    targetMarkerRef.current.setLngLat([lon, lat]).addTo(map);
  }, [lat, lon]);

  return (
    <>
      <p className="admin-group__hint admin-move-map__hint" role={mapError ? "status" : undefined}>
        {t(mapError ? "admin.moveMapUnavailable" : "admin.moveMapHint")}
      </p>
      <div
        ref={containerRef}
        className="admin-move-map"
        data-testid="admin-move-map"
        aria-label={t("admin.moveMapHint")}
        hidden={mapError}
      />
    </>
  );
}
