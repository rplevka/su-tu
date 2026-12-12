import { useEffect, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import type { PoiFeature } from "../lib/api";
import {
  CZ_CENTER,
  CZ_ZOOM,
  bboxFromMapBounds,
  circlePolygon,
  type PolygonFeature,
} from "../lib/map";
import { nextZoomForCluster } from "../lib/clustering";
import type { MapClusterItem, MapItem } from "../lib/mapItems";
import { resolveMapStyle } from "../lib/mapProviders";
import type { GeoPosition } from "../hooks/useGeolocation";
import { categoryTokens } from "@su-tu/shared";

type MapViewProps = {
  items: MapItem[];
  selectedPoi: PoiFeature | null;
  flyToPoi?: PoiFeature | null;
  onFlyComplete?: () => void;
  onSelect: (poi: PoiFeature) => void;
  userPosition: GeoPosition | null;
  onBoundsChange: (bbox: string, center: [number, number], zoom: number) => void;
  initialCenter?: [number, number];
  initialZoom?: number;
  visitedIds?: Set<number>;
};

/**
 * Collection target radius for a category slug per shared tokens.
 * Falls back to 50 m when the slug is unknown.
 */
export function getSelectedTargetRadius(categorySlug: string | null | undefined): number {
  return (
    (categoryTokens as Record<string, { defaultRadiusM?: number }>)[categorySlug ?? ""]
      ?.defaultRadiusM ?? 50
  );
}

/**
 * Build the collection target circle for the selected POI.
 * Takes the already-resolved feature (no network requests) and returns null
 * when nothing is selected.
 */
export function getSelectedTargetFeature(selected: PoiFeature | null): PolygonFeature | null {
  if (!selected) return null;
  const [lon, lat] = selected.geometry.coordinates;
  const radius = getSelectedTargetRadius(selected.properties.category_slug);
  return circlePolygon(lon, lat, radius);
}

function itemKey(item: MapItem): string {
  return item.kind === "cluster" ? `cluster-${item.id}` : `poi-${item.feature.properties.id}`;
}

function clusterSize(count: number): number {
  return count < 10 ? 36 : count < 50 ? 44 : 52;
}

export function MapView({
  items,
  selectedPoi,
  flyToPoi,
  onFlyComplete,
  onSelect,
  userPosition,
  onBoundsChange,
  initialCenter = CZ_CENTER,
  initialZoom = CZ_ZOOM,
  visitedIds,
}: MapViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markersRef = useRef<maplibregl.Marker[]>([]);
  const markersMapRef = useRef<Map<string, maplibregl.Marker>>(new Map());
  // Latest cluster item per marker key. Server cell_id is viewport-relative
  // (gx:gy), so a reused key can identify a different cell after a pan.
  // Click handlers must read this, never creation-time closure data.
  const clusterItemsRef = useRef<Map<string, MapClusterItem>>(new Map());
  const visitedIdsRef = useRef<Set<number> | undefined>(visitedIds);
  const selectedIdRef = useRef<number | null>(selectedPoi?.properties.id ?? null);
  const onSelectRef = useRef(onSelect);
  const onBoundsChangeRef = useRef(onBoundsChange);
  const onFlyCompleteRef = useRef(onFlyComplete);
  const flewToPoiRef = useRef<number | null>(null);
  const [styleReady, setStyleReady] = useState(false);
  const styleReadyRef = useRef(false);

  useEffect(() => {
    visitedIdsRef.current = visitedIds;
  }, [visitedIds]);
  useEffect(() => {
    selectedIdRef.current = selectedPoi?.properties.id ?? null;
  }, [selectedPoi]);
  useEffect(() => {
    onSelectRef.current = onSelect;
  }, [onSelect]);
  useEffect(() => {
    onBoundsChangeRef.current = onBoundsChange;
  }, [onBoundsChange]);
  useEffect(() => {
    onFlyCompleteRef.current = onFlyComplete;
  }, [onFlyComplete]);

  // Init map
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    styleReadyRef.current = false;
    setStyleReady(false);

    const style = resolveMapStyle(
      (import.meta as unknown as { env: Record<string, string | undefined> }).env
        ?.VITE_MAP_STYLE,
    );

    const map = new maplibregl.Map({
      container: containerRef.current,
      style,
      center: initialCenter,
      zoom: initialZoom,
    });

    map.addControl(new maplibregl.NavigationControl(), "top-right");

    mapRef.current = map;
    // expose for puppeteer verification per task (panBy/easeTo)
    (window as unknown as Record<string, unknown>)._map = map;

    const handleMoveEnd = () => {
      if (!mapRef.current) return;
      const bounds = mapRef.current.getBounds();
      const z = Math.floor(mapRef.current.getZoom());
      const bbox = bboxFromMapBounds(bounds);
      const c = mapRef.current.getCenter();
      onBoundsChangeRef.current(bbox, [c.lng, c.lat], z);
      // Pan keeps markers moving continuously via map's Marker update on move.
    };

    map.on("load", () => {
      styleReadyRef.current = true;
      setStyleReady(true);
      // Add user location source + layer for accuracy circle
      if (!map.getSource("user-accuracy")) {
        map.addSource("user-accuracy", {
          type: "geojson",
          data: { type: "FeatureCollection", features: [] },
        });
      }
      if (!map.getLayer("user-accuracy-fill")) {
        map.addLayer({
          id: "user-accuracy-fill",
          type: "fill",
          source: "user-accuracy",
          paint: { "fill-color": "#3b82f6", "fill-opacity": 0.15 },
        });
      }
      if (!map.getLayer("user-accuracy-line")) {
        map.addLayer({
          id: "user-accuracy-line",
          type: "line",
          source: "user-accuracy",
          paint: { "line-color": "#3b82f6", "line-width": 1, "line-opacity": 0.6 },
        });
      }
      // Collection target circle for the selected POI - dedicated source/layer
      // separate from the user-accuracy circle.
      if (!map.getSource("selected-target")) {
        map.addSource("selected-target", {
          type: "geojson",
          data: { type: "FeatureCollection", features: [] },
        });
      }
      if (!map.getLayer("selected-target-fill")) {
        map.addLayer({
          id: "selected-target-fill",
          type: "fill",
          source: "selected-target",
          paint: { "fill-color": "#f59e0b", "fill-opacity": 0.12 },
        });
      }
      if (!map.getLayer("selected-target-line")) {
        map.addLayer({
          id: "selected-target-line",
          type: "line",
          source: "selected-target",
          paint: { "line-color": "#f59e0b", "line-width": 2, "line-opacity": 0.8 },
        });
      }
      handleMoveEnd();
    });
    map.on("moveend", handleMoveEnd);

    return () => {
      // cleanup markers
      for (const m of markersMapRef.current.values()) m.remove();
      markersMapRef.current.clear();
      clusterItemsRef.current.clear();
      for (const m of markersRef.current) m.remove();
      markersRef.current = [];
      styleReadyRef.current = false;
      map.remove();
      mapRef.current = null;
      delete (window as unknown as Record<string, unknown>)._map;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Render the server-provided items. Diff against existing markers so
  // panning does not recreate every marker; recreate POI markers only when
  // their selected or collected styling changes.
  useEffect(() => {
    if (!mapRef.current) return;
    renderItems(items);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, selectedPoi, visitedIds]);

  // Update user location marker + accuracy circle
  // Keep separate user marker ref
  const userMarkerRef = useRef<maplibregl.Marker | null>(null);

  useEffect(() => {
    if (!mapRef.current || !styleReady) return;
    const map = mapRef.current;
    try {
      if (!map.isStyleLoaded()) return;
    } catch {
      return;
    }

    // Ensure source exists (might not be ready if map not loaded)
    const ensureSource = () => {
      try {
        if (!map.isStyleLoaded()) return;
        if (!map.getSource("user-accuracy")) {
          map.addSource("user-accuracy", {
            type: "geojson",
            data: { type: "FeatureCollection", features: [] },
          });
          if (!map.getLayer("user-accuracy-fill")) {
            map.addLayer({
              id: "user-accuracy-fill",
              type: "fill",
              source: "user-accuracy",
              paint: { "fill-color": "#3b82f6", "fill-opacity": 0.15 },
            });
          }
          if (!map.getLayer("user-accuracy-line")) {
            map.addLayer({
              id: "user-accuracy-line",
              type: "line",
              source: "user-accuracy",
              paint: { "line-color": "#3b82f6", "line-width": 1, "line-opacity": 0.6 },
            });
          }
        }
      } catch {
        // Style not ready yet - load handler or next styleReady run will retry.
      }
    };

    if (!userPosition) {
      // clear
      if (userMarkerRef.current) {
        userMarkerRef.current.remove();
        userMarkerRef.current = null;
      }
      try {
        if (map.isStyleLoaded() && map.getSource("user-accuracy")) {
          const src = map.getSource("user-accuracy") as maplibregl.GeoJSONSource;
          src.setData({ type: "FeatureCollection", features: [] });
        }
      } catch {
        // ignore - style not ready
      }
      return;
    }

    const lngLat: [number, number] = [userPosition.lon, userPosition.lat];
    ensureSource();
    // update accuracy circle
    const acc = userPosition.accuracy;
    try {
      if (map.isStyleLoaded() && map.getSource("user-accuracy")) {
        const src = map.getSource("user-accuracy") as maplibregl.GeoJSONSource;
        const poly = circlePolygon(lngLat[0], lngLat[1], Math.min(acc, 200));
        src.setData({ type: "FeatureCollection", features: [poly] });
      }
    } catch {
      // ignore - style not ready, will retry on next styleReady change
    }
    // user dot marker
    if (!userMarkerRef.current) {
      const el = document.createElement("div");
      el.className = "user-dot";
      el.style.width = "16px";
      el.style.height = "16px";
      el.style.background = "#2563eb";
      el.style.border = "2px solid white";
      el.style.borderRadius = "50%";
      el.style.boxShadow = "0 0 6px rgba(37,99,235,0.6)";
      userMarkerRef.current = new maplibregl.Marker({ element: el }).setLngLat(lngLat).addTo(map);
    } else {
      userMarkerRef.current.setLngLat(lngLat);
    }
    // flyTo if first locate?
    // Parent handles flyTo via prop change; we also can ease?
  }, [userPosition, styleReady]);

  // Collection target circle for the selected POI.
  // Takes the already-resolved feature (no network requests); radius from
  // categoryTokens defaultRadiusM with 50 m fallback for unknown slugs.
  // Dedicated selected-target source/layer keeps the existing user-accuracy
  // circle behavior unchanged.
  useEffect(() => {
    if (!mapRef.current || !styleReady) return;
    const map = mapRef.current;
    try {
      if (!map.isStyleLoaded()) return;
    } catch {
      return;
    }

    const ensureSelectedTargetSource = () => {
      try {
        if (!map.isStyleLoaded()) return;
        if (!map.getSource("selected-target")) {
          map.addSource("selected-target", {
            type: "geojson",
            data: { type: "FeatureCollection", features: [] },
          });
        }
        if (!map.getLayer("selected-target-fill")) {
          map.addLayer({
            id: "selected-target-fill",
            type: "fill",
            source: "selected-target",
            paint: { "fill-color": "#f59e0b", "fill-opacity": 0.12 },
          });
        }
        if (!map.getLayer("selected-target-line")) {
          map.addLayer({
            id: "selected-target-line",
            type: "line",
            source: "selected-target",
            paint: { "line-color": "#f59e0b", "line-width": 2, "line-opacity": 0.8 },
          });
        }
      } catch {
        // Style not ready yet - will retry when styleReady flips on load.
      }
    };

    ensureSelectedTargetSource();
    const feature = getSelectedTargetFeature(selectedPoi);
    try {
      if (map.isStyleLoaded() && map.getSource("selected-target")) {
        const src = map.getSource("selected-target") as maplibregl.GeoJSONSource;
        src.setData({ type: "FeatureCollection", features: feature ? [feature] : [] });
      }
    } catch {
      // ignore - style not ready
    }
  }, [selectedPoi, styleReady]);

  // Center on user when userPosition changes externally should fly
  useEffect(() => {
    if (!mapRef.current || !userPosition) return;
    // Only fly if user explicitly located: check if map center far
    // Do immediate fly once per locate update
    mapRef.current.flyTo({ center: [userPosition.lon, userPosition.lat], zoom: 14, essential: true });
  }, [userPosition]);

  // Deep-link fly: once per POI id, center the map on the selected feature.
  useEffect(() => {
    if (!mapRef.current || !flyToPoi) return;
    const id = flyToPoi.properties.id;
    if (flewToPoiRef.current === id) return;
    flewToPoiRef.current = id;
    const [lon, lat] = flyToPoi.geometry.coordinates;
    mapRef.current.flyTo({ center: [lon, lat], zoom: 14, essential: true });
    onFlyCompleteRef.current?.();
  }, [flyToPoi]);

  function renderItems(nextItems: MapItem[]) {
    if (!mapRef.current) return;
    // Diff to keep existing markers for continuous movement; only marker
    // set changes (server zoom change) or style changes cause recreation.
    const newKeys = new Set<string>();
    const toCreate: MapItem[] = [];

    for (const item of nextItems) {
      const key = itemKey(item);
      newKeys.add(key);
      // Keep the latest cluster data for click handlers even when the marker
      // itself is only moved in place below.
      if (item.kind === "cluster") clusterItemsRef.current.set(key, item);
      const existing = markersMapRef.current.get(key);
      if (!existing) {
        toCreate.push(item);
        continue;
      }
      if (item.kind === "cluster") {
        existing.setLngLat([item.lon, item.lat]);
        const el = existing.getElement();
        const newText = String(item.count);
        if (el.textContent !== newText) el.textContent = newText;
        const size = clusterSize(item.count);
        el.style.width = `${size}px`;
        el.style.height = `${size}px`;
      } else {
        const [lon, lat] = item.feature.geometry.coordinates;
        existing.setLngLat([lon, lat]);
        const props = item.feature.properties;
        const isSelected = selectedIdRef.current === props.id;
        const isCollected = visitedIdsRef.current?.has(props.id) ?? false;
        const el = existing.getElement();
        const hasCollected = el.classList.contains("poi-marker--collected");
        const hasSelected = el.classList.contains("poi-marker--selected");
        if (hasCollected !== isCollected || hasSelected !== isSelected) {
          // style changed, recreate marker to update colors/badge
          existing.remove();
          markersMapRef.current.delete(key);
          toCreate.push(item);
        }
      }
    }

    // remove old markers not in new set
    for (const [key, marker] of markersMapRef.current.entries()) {
      if (!newKeys.has(key)) {
        marker.remove();
        markersMapRef.current.delete(key);
        clusterItemsRef.current.delete(key);
      }
    }

    for (const item of toCreate) {
      const key = itemKey(item);
      if (item.kind === "cluster") {
        const count = item.count;
        const el = document.createElement("div");
        el.className = "cluster-marker";
        el.textContent = String(count);
        // dynamic size
        const size = clusterSize(count);
        el.style.width = `${size}px`;
        el.style.height = `${size}px`;
        el.style.display = "flex";
        el.style.alignItems = "center";
        el.style.justifyContent = "center";
        el.style.borderRadius = "50%";
        el.style.background = "#1e40af";
        el.style.color = "white";
        el.style.fontWeight = "700";
        el.style.fontSize = "13px";
        el.style.border = "2px solid white";
        el.style.boxShadow = "0 2px 8px rgba(0,0,0,0.25)";
        el.style.cursor = "pointer";
        el.addEventListener("click", () => {
          // Click on a cluster zooms in centered on the cluster.
          // Read the latest item for this key: server cell_id is
          // viewport-relative (gx:gy), so the marker may have been reused for
          // a different cell since this element was created.
          const latest = clusterItemsRef.current.get(key);
          if (!latest) return;
          mapRef.current?.easeTo({
            center: [latest.lon, latest.lat],
            zoom: nextZoomForCluster(mapRef.current?.getZoom() ?? initialZoom),
            duration: 400,
          });
        });
        const marker = new maplibregl.Marker({ element: el })
          .setLngLat([item.lon, item.lat])
          .addTo(mapRef.current);
        markersMapRef.current.set(key, marker);
      } else {
        const poi = item.feature;
        const props = poi.properties;
        const cat = props.category_slug as string;
        const el = document.createElement("div");
        const isSelected = selectedIdRef.current === props.id;
        const isCollected = visitedIdsRef.current?.has(props.id) ?? false;
        const token = (categoryTokens as Record<string, { color: string; label: string }>)[cat];
        const baseColor = token?.color ?? (cat === "soutok" ? "#1e40af" : "#0e7490");
        const bg = isSelected ? "#f59e0b" : baseColor;
        // Keep same category shape/color from tokens, differentiate collected via green ring + check badge + opacity per §9.4
        el.className = `poi-marker poi-marker--${cat}${isSelected ? " poi-marker--selected" : ""}${isCollected ? " poi-marker--collected" : " poi-marker--not-collected"}`;
        el.style.width = "28px";
        el.style.height = "28px";
        el.style.borderRadius = "50%";
        el.style.background = bg;
        el.style.border = "2px solid white";
        if (isSelected) {
          el.style.boxShadow = "0 0 0 3px rgba(245,158,11,0.5), 0 2px 8px rgba(0,0,0,0.3)";
          el.style.opacity = "1";
        } else if (isCollected) {
          el.style.boxShadow = "0 0 0 3px #16a34a, 0 2px 6px rgba(0,0,0,0.3)";
          el.style.opacity = "1";
        } else {
          el.style.boxShadow = "0 2px 6px rgba(0,0,0,0.3)";
          el.style.opacity = "0.88";
        }
        el.style.display = "flex";
        el.style.alignItems = "center";
        el.style.justifyContent = "center";
        el.style.cursor = "pointer";
        el.style.fontSize = "14px";
        el.style.color = "white";
        el.title = props.name;
        if (isCollected) {
          el.setAttribute("aria-label", `${props.name} - collected`);
        } else {
          el.setAttribute("aria-label", `${props.name} - not collected`);
        }
        // icon text: soutok merging arrows, pramen droplet - same shape per §9.4, badge differentiates
        el.textContent = cat === "soutok" ? "≋" : "💧";
        if (isCollected) {
          const badge = document.createElement("div");
          badge.textContent = "✓";
          badge.setAttribute("aria-hidden", "true");
          badge.style.position = "absolute";
          badge.style.top = "-5px";
          badge.style.right = "-5px";
          badge.style.width = "14px";
          badge.style.height = "14px";
          badge.style.borderRadius = "50%";
          badge.style.background = "#16a34a";
          badge.style.color = "white";
          badge.style.fontSize = "10px";
          badge.style.fontWeight = "700";
          badge.style.display = "flex";
          badge.style.alignItems = "center";
          badge.style.justifyContent = "center";
          badge.style.border = "2px solid white";
          badge.style.boxShadow = "0 1px 3px rgba(0,0,0,0.25)";
          badge.style.lineHeight = "1";
          badge.style.pointerEvents = "none";
          el.appendChild(badge);
        }
        el.addEventListener("click", () => {
          onSelectRef.current(poi);
        });
        const marker = new maplibregl.Marker({ element: el })
          .setLngLat(poi.geometry.coordinates as [number, number])
          .addTo(mapRef.current);
        markersMapRef.current.set(key, marker);
      }
    }
    // keep array ref in sync for legacy cleanup
    markersRef.current = Array.from(markersMapRef.current.values());
  }

  return (
    <div
      ref={containerRef}
      className="map-container"
      style={{ width: "100%", height: "100%", minHeight: 400 }}
      data-testid="map-container"
    />
  );
}
