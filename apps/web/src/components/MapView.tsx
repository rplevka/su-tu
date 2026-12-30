import { useEffect, useRef, useState } from "react";
import * as maplibregl from "maplibre-gl";
import Supercluster from "supercluster";
import "maplibre-gl/dist/maplibre-gl.css";
import type { PoiFeature, StagingCandidatePoint } from "../lib/api";
import { CZ_CENTER, CZ_ZOOM, bboxFromMapBounds, circlePolygon } from "../lib/map";
import {
  nextZoomForCluster,
  toSuperclusterPoints,
} from "../lib/clustering";
import { resolveMapStyle } from "../lib/mapProviders";
import type { GeoPosition } from "../hooks/useGeolocation";
import { categoryTokens, haversineMeters } from "@su-tu/shared";
import { markerBadge } from "../lib/markerBadge";
import { unobstructedBottomPadding } from "../lib/mapFocus";
import { userPointerRotation } from "../lib/heading";
import {
  formatMeasureDistance,
  MEASURE_CLEANUP_MS,
  MEASURE_FADE_MS,
  MEASURE_HOLD_MS,
  MEASURE_MOVE_CANCEL_PX,
  touchMovedBeyond,
} from "../lib/touchMeasure";

export type FixPositionOverlay = {
  originalLat: number;
  originalLon: number;
  lat: number;
  lon: number;
};

type MapViewProps = {
  pois: PoiFeature[];
  candidates?: StagingCandidatePoint[];
  selectedId: number | null;
  focusPoi?: { id: number; lon: number; lat: number; nonce: number } | null;
  onSelect: (poi: PoiFeature) => void;
  onSelectCandidate?: (candidate: StagingCandidatePoint) => void;
  fixPosition?: FixPositionOverlay | null;
  onFixPick?: (lat: number, lon: number) => void;
  userPosition: GeoPosition | null;
  following?: boolean;
  heading?: number | null;
  rotateMap?: boolean;
  rotationLocked?: boolean;
  compassLabel?: string;
  onCompassToggle?: () => void;
  onUserDragStart?: () => void;
  onBoundsChange: (bbox: string, center: [number, number], zoom: number) => void;
  initialCenter?: [number, number];
  initialZoom?: number;
  visitedIds?: Set<number>;
  categoryColors: Record<string, string>;
};

function ensureCandidateLayer(map: maplibregl.Map) {
  try {
    if (!map.getSource("candidate-points")) {
      map.addSource("candidate-points", {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
      });
    }
    if (!map.getLayer("candidate-points-circle")) {
      map.addLayer({
        id: "candidate-points-circle",
        type: "circle",
        source: "candidate-points",
        paint: {
          "circle-radius": 7,
          "circle-color": "#f97316",
          "circle-opacity": 0.55,
          "circle-stroke-color": "#ffffff",
          "circle-stroke-width": 1.5,
          "circle-stroke-opacity": 0.9,
        },
      });
    }
  } catch {
    // style not ready yet
  }
}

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
 * Resolves the selected POI from the already-loaded pois array in memory
 * (no network requests); returns null when nothing is selected or when
 * selectedId matches no POI in pois.
 */
export function getSelectedTargetFeature(
  pois: PoiFeature[],
  selectedId: number | null,
): GeoJSON.Feature<GeoJSON.Polygon> | null {
  if (selectedId == null) return null;
  const selected = pois.find((f) => f.properties.id === selectedId);
  if (!selected) return null;
  const [lon, lat] = selected.geometry.coordinates;
  const radius = getSelectedTargetRadius(selected.properties.category_slug);
  return circlePolygon(lon, lat, radius);
}

export function MapView({
  pois,
  candidates,
  selectedId,
  focusPoi,
  onSelect,
  onSelectCandidate,
  fixPosition,
  onFixPick,
  userPosition,
  following = false,
  heading = null,
  rotateMap = false,
  rotationLocked = false,
  compassLabel,
  onCompassToggle,
  onUserDragStart,
  onBoundsChange,
  initialCenter = CZ_CENTER,
  initialZoom = CZ_ZOOM,
  visitedIds,
  categoryColors,
}: MapViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markersRef = useRef<maplibregl.Marker[]>([]);
  const markersMapRef = useRef<Map<string, maplibregl.Marker>>(new Map());
  const clusterRef = useRef<Supercluster>(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    new (Supercluster as unknown as new (opts: any) => Supercluster)({
      radius: 50,
      maxZoom: 16,
      minPoints: 2,
    }),
  );
  const poiMapRef = useRef<Map<number, PoiFeature>>(new Map());
  const hasFittedRef = useRef(false);
  const prevZoomRef = useRef<number | null>(null);
  const visitedIdsRef = useRef<Set<number> | undefined>(visitedIds);
  const selectedIdRef = useRef<number | null>(selectedId);
  const categoryColorsRef = useRef<Record<string, string>>(categoryColors);
  const onBoundsChangeRef = useRef(onBoundsChange);
  const candidatesRef = useRef<StagingCandidatePoint[]>(candidates ?? []);
  const onSelectCandidateRef = useRef(onSelectCandidate);
  const fixPositionRef = useRef<FixPositionOverlay | null>(fixPosition ?? null);
  const onFixPickRef = useRef(onFixPick);
  const onUserDragStartRef = useRef(onUserDragStart);
  const onCompassToggleRef = useRef(onCompassToggle);
  const prevFollowingRef = useRef(false);
  const zoomOnNextFollowRef = useRef(false);
  const autoCenteredRef = useRef(false);
  const autoCenterBlockedRef = useRef(false);
  const rotationLockedRef = useRef(rotationLocked);
  const fixOriginalMarkerRef = useRef<maplibregl.Marker | null>(null);
  const fixTargetMarkerRef = useRef<maplibregl.Marker | null>(null);
  const updateClustersRef = useRef<(zoom: number) => void>(() => {});
  const [styleReady, setStyleReady] = useState(false);
  const styleReadyRef = useRef(false);

  useEffect(() => {
    visitedIdsRef.current = visitedIds;
  }, [visitedIds]);
  useEffect(() => {
    selectedIdRef.current = selectedId;
  }, [selectedId]);
  useEffect(() => {
    categoryColorsRef.current = categoryColors;
  }, [categoryColors]);
  useEffect(() => {
    onBoundsChangeRef.current = onBoundsChange;
  }, [onBoundsChange]);
  useEffect(() => {
    candidatesRef.current = candidates ?? [];
  }, [candidates]);
  useEffect(() => {
    onSelectCandidateRef.current = onSelectCandidate;
  }, [onSelectCandidate]);
  useEffect(() => {
    fixPositionRef.current = fixPosition ?? null;
  }, [fixPosition]);
  useEffect(() => {
    onFixPickRef.current = onFixPick;
  }, [onFixPick]);
  useEffect(() => {
    onUserDragStartRef.current = onUserDragStart;
  }, [onUserDragStart]);
  useEffect(() => {
    onCompassToggleRef.current = onCompassToggle;
  }, [onCompassToggle]);
  useEffect(() => {
    rotationLockedRef.current = rotationLocked;
  }, [rotationLocked]);

  // Init map
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const container = containerRef.current;
    styleReadyRef.current = false;
    setStyleReady(false);

    const style = resolveMapStyle(
      (import.meta as unknown as { env: Record<string, string | undefined> }).env
        ?.VITE_MAP_STYLE,
    );

    const map = new maplibregl.Map({
      container,
      style,
      center: initialCenter,
      zoom: initialZoom,
    });

    map.addControl(new maplibregl.NavigationControl(), "top-right");

    // MapLibre's native compass resets bearing to zero without updating React
    // rotate state. Intercept it in capture phase and use the shared toggle.
    function handleCompassClick(event: MouseEvent) {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (!target.closest(".maplibregl-ctrl-compass")) return;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      onCompassToggleRef.current?.();
    }
    function handleCompassPointerDown(event: Event) {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (!target.closest(".maplibregl-ctrl-compass")) return;
      event.stopPropagation();
    }
    container.addEventListener("click", handleCompassClick, true);
    container.addEventListener("mousedown", handleCompassPointerDown, true);
    container.addEventListener("touchstart", handleCompassPointerDown, true);

    // Two-finger hold distance measure overlay and touch handlers.
    const measureOverlay = document.createElement("div");
    measureOverlay.className = "measure-overlay";
    measureOverlay.setAttribute("aria-hidden", "true");
    const measureSvg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    const measureLine = document.createElementNS("http://www.w3.org/2000/svg", "line");
    measureLine.setAttribute("id", "measure-line");
    measureLine.setAttribute("class", "measure-line");
    const measurePoint1 = document.createElementNS("http://www.w3.org/2000/svg", "circle");
    measurePoint1.setAttribute("id", "measure-point-1");
    measurePoint1.setAttribute("class", "measure-point");
    measurePoint1.setAttribute("r", "5");
    const measurePoint2 = document.createElementNS("http://www.w3.org/2000/svg", "circle");
    measurePoint2.setAttribute("id", "measure-point-2");
    measurePoint2.setAttribute("class", "measure-point");
    measurePoint2.setAttribute("r", "5");
    measureSvg.appendChild(measureLine);
    measureSvg.appendChild(measurePoint1);
    measureSvg.appendChild(measurePoint2);
    const measureLabel = document.createElement("div");
    measureLabel.id = "measure-label";
    measureLabel.className = "measure-label";
    measureOverlay.appendChild(measureSvg);
    measureOverlay.appendChild(measureLabel);
    container.appendChild(measureOverlay);

    let measureActive = false;
    let measurePending: {
      id1: number;
      id2: number;
      start1: { x: number; y: number };
      start2: { x: number; y: number };
      t1: Touch;
      t2: Touch;
    } | null = null;
    let measureHoldTimer: number | null = null;
    let measureHideTimer: number | null = null;
    let measureCleanupTimer: number | null = null;
    let measureTouchZoomWasEnabled = false;
    let measureTouchPitchWasEnabled = false;
    let measureDragPanWasEnabled = false;
    let measureDragRotateWasEnabled = false;

    function clearMeasureTimers() {
      if (measureHideTimer != null) {
        window.clearTimeout(measureHideTimer);
        measureHideTimer = null;
      }
      if (measureCleanupTimer != null) {
        window.clearTimeout(measureCleanupTimer);
        measureCleanupTimer = null;
      }
    }
    function cancelMeasureHold() {
      if (measureHoldTimer != null) {
        window.clearTimeout(measureHoldTimer);
        measureHoldTimer = null;
      }
      measurePending = null;
    }
    function lockMeasureHandlers() {
      measureTouchZoomWasEnabled = map.touchZoomRotate.isEnabled();
      if (measureTouchZoomWasEnabled) map.touchZoomRotate.disable();
      measureTouchPitchWasEnabled = map.touchPitch.isEnabled();
      if (measureTouchPitchWasEnabled) map.touchPitch.disable();
      measureDragPanWasEnabled = map.dragPan.isEnabled();
      if (measureDragPanWasEnabled) map.dragPan.disable();
      measureDragRotateWasEnabled = map.dragRotate.isEnabled();
      if (measureDragRotateWasEnabled) map.dragRotate.disable();
    }
    function restoreMeasureHandlers() {
      if (measureTouchZoomWasEnabled) {
        map.touchZoomRotate.enable();
        if (rotationLockedRef.current) map.touchZoomRotate.disableRotation();
      }
      if (measureTouchPitchWasEnabled) map.touchPitch.enable();
      if (measureDragPanWasEnabled) map.dragPan.enable();
      if (measureDragRotateWasEnabled) {
        map.dragRotate.enable();
        if (rotationLockedRef.current) map.dragRotate.disable();
      }
      measureTouchZoomWasEnabled = false;
      measureTouchPitchWasEnabled = false;
      measureDragPanWasEnabled = false;
      measureDragRotateWasEnabled = false;
    }
    function findTouch(touches: TouchList, id: number): Touch | null {
      for (let i = 0; i < touches.length; i++) {
        if (touches[i].identifier === id) return touches[i];
      }
      return null;
    }
    function updateMeasurePair(t1: Touch, t2: Touch) {
      const rect = container.getBoundingClientRect();
      const x1 = t1.clientX - rect.left;
      const y1 = t1.clientY - rect.top;
      const x2 = t2.clientX - rect.left;
      const y2 = t2.clientY - rect.top;
      measureLine.setAttribute("x1", String(x1));
      measureLine.setAttribute("y1", String(y1));
      measureLine.setAttribute("x2", String(x2));
      measureLine.setAttribute("y2", String(y2));
      measurePoint1.setAttribute("cx", String(x1));
      measurePoint1.setAttribute("cy", String(y1));
      measurePoint2.setAttribute("cx", String(x2));
      measurePoint2.setAttribute("cy", String(y2));
      measureLabel.style.left = `${(x1 + x2) / 2}px`;
      measureLabel.style.top = `${(y1 + y2) / 2}px`;
      const p1 = map.unproject([x1, y1]);
      const p2 = map.unproject([x2, y2]);
      const meters = haversineMeters(
        { lat: p1.lat, lon: p1.lng },
        { lat: p2.lat, lon: p2.lng },
      );
      measureLabel.textContent = formatMeasureDistance(meters);
    }
    function showMeasure(t1: Touch, t2: Touch) {
      cancelMeasureHold();
      clearMeasureTimers();
      updateMeasurePair(t1, t2);
      measureOverlay.classList.remove("fading");
      measureOverlay.classList.add("active");
      if (!measureActive) lockMeasureHandlers();
      measureActive = true;
    }
    function startMeasureHold(t1: Touch, t2: Touch) {
      cancelMeasureHold();
      clearMeasureTimers();
      if (measureActive) {
        measureActive = false;
        restoreMeasureHandlers();
      }
      measureOverlay.classList.remove("active", "fading");
      measurePending = {
        id1: t1.identifier,
        id2: t2.identifier,
        start1: { x: t1.clientX, y: t1.clientY },
        start2: { x: t2.clientX, y: t2.clientY },
        t1,
        t2,
      };
      measureHoldTimer = window.setTimeout(() => {
        measureHoldTimer = null;
        if (!measurePending) return;
        const pending = measurePending;
        measurePending = null;
        showMeasure(pending.t1, pending.t2);
      }, MEASURE_HOLD_MS);
    }
    function scheduleMeasureFade() {
      if (!measureActive) return;
      measureActive = false;
      restoreMeasureHandlers();
      if (measureHideTimer != null) window.clearTimeout(measureHideTimer);
      measureHideTimer = window.setTimeout(() => {
        measureHideTimer = null;
        measureOverlay.classList.remove("active");
        measureOverlay.classList.add("fading");
        measureCleanupTimer = window.setTimeout(() => {
          measureCleanupTimer = null;
          measureOverlay.classList.remove("fading");
        }, MEASURE_CLEANUP_MS);
      }, MEASURE_FADE_MS);
    }
    function isMapControlTarget(event: TouchEvent): boolean {
      const target = event.target;
      return target instanceof Element && Boolean(target.closest(".maplibregl-control-container"));
    }
    function handleMeasureTouchStart(event: TouchEvent) {
      if (isMapControlTarget(event)) return;
      if (event.touches.length === 2) startMeasureHold(event.touches[0], event.touches[1]);
    }
    function handleMeasureTouchMove(event: TouchEvent) {
      if (event.touches.length !== 2) return;
      if (measurePending) {
        const first = findTouch(event.touches, measurePending.id1);
        const second = findTouch(event.touches, measurePending.id2);
        if (!first || !second) {
          cancelMeasureHold();
          return;
        }
        if (
          touchMovedBeyond(
            measurePending.start1,
            measurePending.start2,
            { x: first.clientX, y: first.clientY },
            { x: second.clientX, y: second.clientY },
            MEASURE_MOVE_CANCEL_PX,
          )
        ) {
          cancelMeasureHold();
          return;
        }
        measurePending.t1 = first;
        measurePending.t2 = second;
      } else if (measureActive) {
        event.stopPropagation();
        event.preventDefault();
        updateMeasurePair(event.touches[0], event.touches[1]);
      }
    }
    function handleMeasureTouchEnd(event: TouchEvent) {
      if (measurePending && event.touches.length < 2) cancelMeasureHold();
      if (event.touches.length === 0) scheduleMeasureFade();
    }
    container.addEventListener("touchstart", handleMeasureTouchStart, {
      passive: true,
      capture: true,
    });
    container.addEventListener("touchmove", handleMeasureTouchMove, {
      passive: false,
      capture: true,
    });
    container.addEventListener("touchend", handleMeasureTouchEnd, {
      passive: true,
      capture: true,
    });
    container.addEventListener("touchcancel", handleMeasureTouchEnd, {
      passive: true,
      capture: true,
    });
    function cleanupMeasure() {
      clearMeasureTimers();
      cancelMeasureHold();
      restoreMeasureHandlers();
      measureActive = false;
      container.removeEventListener("click", handleCompassClick, true);
      container.removeEventListener("mousedown", handleCompassPointerDown, true);
      container.removeEventListener("touchstart", handleCompassPointerDown, true);
      container.removeEventListener("touchstart", handleMeasureTouchStart, true);
      container.removeEventListener("touchmove", handleMeasureTouchMove, true);
      container.removeEventListener("touchend", handleMeasureTouchEnd, true);
      container.removeEventListener("touchcancel", handleMeasureTouchEnd, true);
      measureOverlay.remove();
    }

    map.on("click", (event) => {
      if (!fixPositionRef.current) return;
      onFixPickRef.current?.(event.lngLat.lat, event.lngLat.lng);
    });
    map.on("dragstart", () => {
      autoCenterBlockedRef.current = true;
      onUserDragStartRef.current?.();
    });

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
      // Only recluster when zoom integer changes; pan keeps markers moving continuously via map's Marker update on move
      if (prevZoomRef.current !== z) {
        prevZoomRef.current = z;
        updateClustersRef.current(z);
      }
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
      ensureCandidateLayer(map);
      map.on("click", "candidate-points-circle", (event) => {
        if (fixPositionRef.current) return;
        const id = Number(event.features?.[0]?.properties?.id);
        if (!Number.isFinite(id)) return;
        const candidate = candidatesRef.current.find((item) => item.id === id);
        if (candidate) onSelectCandidateRef.current?.(candidate);
      });
      map.on("mouseenter", "candidate-points-circle", () => {
        map.getCanvas().style.cursor = "pointer";
      });
      map.on("mouseleave", "candidate-points-circle", () => {
        map.getCanvas().style.cursor = "";
      });
      prevZoomRef.current = Math.floor(map.getZoom());
      handleMoveEnd();
      // initial clusters with global bbox
      updateClustersRef.current(prevZoomRef.current);
    });
    map.on("moveend", handleMoveEnd);

    return () => {
      cleanupMeasure();
      // cleanup markers
      for (const m of markersMapRef.current.values()) m.remove();
      markersMapRef.current.clear();
      for (const m of markersRef.current) m.remove();
      markersRef.current = [];
      if (fixOriginalMarkerRef.current) {
        fixOriginalMarkerRef.current.remove();
        fixOriginalMarkerRef.current = null;
      }
      if (fixTargetMarkerRef.current) {
        fixTargetMarkerRef.current.remove();
        fixTargetMarkerRef.current = null;
      }
      styleReadyRef.current = false;
      map.remove();
      mapRef.current = null;
      delete (window as unknown as Record<string, unknown>)._map;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Update supercluster when pois change - points built via shared
  // clustering helper so launch-volume behavior is tested without a DOM.
  useEffect(() => {
    const points = toSuperclusterPoints(pois);
    // load expects array
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (clusterRef.current as any).load(points);
    poiMapRef.current = new Map(pois.map((f) => [f.properties.id, f]));
    if (mapRef.current) {
      const z = Math.floor(mapRef.current.getZoom());
      prevZoomRef.current = z;
      updateClustersRef.current(z);
    }
    // if first load and pois exist, maybe fit? keep center CZ for now
    if (!hasFittedRef.current && pois.length > 0 && mapRef.current) {
      hasFittedRef.current = true;
      // Don't auto-fit to keep Czechia view stable; user can locate
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pois]);

  // Update user location marker + accuracy circle
  // Keep separate user marker ref
  const userMarkerRef = useRef<maplibregl.Marker | null>(null);
  const userMarkerArrowRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!mapRef.current || !styleReady) return;
    const map = mapRef.current;

    // Ensure source exists (might not be ready if map not loaded)
    const ensureSource = () => {
      try {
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
      userMarkerArrowRef.current = null;
      try {
        if (map.getSource("user-accuracy")) {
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
      if (map.getSource("user-accuracy")) {
        const src = map.getSource("user-accuracy") as maplibregl.GeoJSONSource;
        const poly = circlePolygon(lngLat[0], lngLat[1], Math.min(acc, 200));
        src.setData({ type: "FeatureCollection", features: [poly] });
      }
    } catch {
      // ignore - style not ready, will retry on next styleReady change
    }
    // User location pointer: CSS triangle plus center dot, rotated by heading.
    if (!userMarkerRef.current) {
      const el = document.createElement("div");
      el.className = "user-marker";
      el.style.width = "40px";
      el.style.height = "40px";
      el.style.display = "flex";
      el.style.alignItems = "center";
      el.style.justifyContent = "center";
      el.style.pointerEvents = "none";
      el.style.zIndex = "5";

      const arrow = document.createElement("div");
      arrow.className = "user-heading-arrow";
      arrow.style.position = "absolute";
      arrow.style.top = "0";
      arrow.style.left = "0";
      arrow.style.width = "40px";
      arrow.style.height = "40px";
      arrow.style.transformOrigin = "20px 20px";

      const pointerBorder = document.createElement("div");
      pointerBorder.className = "user-heading-pointer-border";
      pointerBorder.style.position = "absolute";
      pointerBorder.style.top = "1px";
      pointerBorder.style.left = "50%";
      pointerBorder.style.width = "0";
      pointerBorder.style.height = "0";
      pointerBorder.style.marginLeft = "-9px";
      pointerBorder.style.borderLeft = "9px solid transparent";
      pointerBorder.style.borderRight = "9px solid transparent";
      pointerBorder.style.borderBottom = "22px solid #ffffff";

      const pointer = document.createElement("div");
      pointer.className = "user-heading-pointer";
      pointer.style.position = "absolute";
      pointer.style.top = "4px";
      pointer.style.left = "50%";
      pointer.style.width = "0";
      pointer.style.height = "0";
      pointer.style.marginLeft = "-6px";
      pointer.style.borderLeft = "6px solid transparent";
      pointer.style.borderRight = "6px solid transparent";
      pointer.style.borderBottom = "16px solid #2563eb";

      const dot = document.createElement("div");
      dot.className = "user-dot";
      dot.style.position = "absolute";
      dot.style.top = "50%";
      dot.style.left = "50%";
      dot.style.width = "14px";
      dot.style.height = "14px";
      dot.style.transform = "translate(-50%, -50%)";
      dot.style.background = "#2563eb";
      dot.style.border = "2px solid #ffffff";
      dot.style.borderRadius = "50%";
      dot.style.boxSizing = "border-box";

      arrow.appendChild(pointerBorder);
      arrow.appendChild(pointer);
      el.appendChild(arrow);
      el.appendChild(dot);
      userMarkerArrowRef.current = arrow;
      userMarkerRef.current = new maplibregl.Marker({ element: el }).setLngLat(lngLat).addTo(map);
    } else {
      userMarkerRef.current.setLngLat(lngLat);
    }
  }, [userPosition, styleReady]);

  // Heading arrow stays up in rotate-map mode and turns with the compass on north-up.
  useEffect(() => {
    const arrow = userMarkerArrowRef.current;
    if (!arrow) return;
    const rotation = userPointerRotation(heading, rotateMap && !rotationLocked) ?? 0;
    arrow.style.transform = `rotate(${rotation}deg)`;
  }, [heading, rotateMap, rotationLocked, userPosition, styleReady]);

  // Collection target circle for the selected POI.
  // Resolves the selected POI from the already-loaded pois array in memory
  // (no network requests); radius from categoryTokens defaultRadiusM with
  // 50 m fallback for unknown slugs. Dedicated selected-target source/layer
  // keeps the existing user-accuracy circle behavior unchanged.
  useEffect(() => {
    if (!mapRef.current || !styleReady) return;
    const map = mapRef.current;

    const ensureSelectedTargetSource = () => {
      try {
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
    const feature = getSelectedTargetFeature(pois, selectedId);
    try {
      if (map.getSource("selected-target")) {
        const src = map.getSource("selected-target") as maplibregl.GeoJSONSource;
        src.setData({ type: "FeatureCollection", features: feature ? [feature] : [] });
      }
    } catch {
      // ignore - style not ready
    }
  }, [pois, selectedId, styleReady]);

  // Render pending staging candidates as translucent orange points.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReady) return;
    try {
      ensureCandidateLayer(map);
      const source = map.getSource("candidate-points") as maplibregl.GeoJSONSource | undefined;
      source?.setData({
        type: "FeatureCollection",
        features: (candidates ?? []).map((candidate) => ({
          type: "Feature" as const,
          geometry: {
            type: "Point" as const,
            coordinates: [candidate.lon, candidate.lat] as [number, number],
          },
          properties: {
            id: candidate.id,
            name: candidate.name,
            category_slug: candidate.category_slug,
            confidence: candidate.confidence,
          },
        })),
      });
    } catch {
      // style not ready yet
    }
  }, [candidates, styleReady]);

  // Fix-position overlay markers: original position stays visible, target follows clicks.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReady) return;
    if (!fixPosition) {
      if (fixOriginalMarkerRef.current) {
        fixOriginalMarkerRef.current.remove();
        fixOriginalMarkerRef.current = null;
      }
      if (fixTargetMarkerRef.current) {
        fixTargetMarkerRef.current.remove();
        fixTargetMarkerRef.current = null;
      }
      return;
    }
    if (!fixOriginalMarkerRef.current) {
      fixOriginalMarkerRef.current = new maplibregl.Marker({ color: "#64748b" })
        .setLngLat([fixPosition.originalLon, fixPosition.originalLat])
        .addTo(map);
    } else {
      fixOriginalMarkerRef.current.setLngLat([fixPosition.originalLon, fixPosition.originalLat]);
    }
    if (!fixTargetMarkerRef.current) {
      fixTargetMarkerRef.current = new maplibregl.Marker({ color: "#f59e0b" })
        .setLngLat([fixPosition.lon, fixPosition.lat])
        .addTo(map);
    } else {
      fixTargetMarkerRef.current.setLngLat([fixPosition.lon, fixPosition.lat]);
    }
  }, [fixPosition, styleReady]);

  // Center on the original point when fix-position mode starts.
  const fixOriginalLat = fixPosition?.originalLat;
  const fixOriginalLon = fixPosition?.originalLon;
  useEffect(() => {
    const map = mapRef.current;
    if (!map || fixOriginalLat == null || fixOriginalLon == null) return;
    map.flyTo({ center: [fixOriginalLon, fixOriginalLat], zoom: 15, essential: true });
  }, [fixOriginalLat, fixOriginalLon]);

  // Center on a spring selected from a confluence dialog or a ?poi= deep link.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReady || !focusPoi) return;
    autoCenterBlockedRef.current = true;
    const frame = requestAnimationFrame(() => {
      const currentMap = mapRef.current;
      if (!currentMap) return;
      const container = containerRef.current;
      const sheet =
        typeof document !== "undefined"
          ? document.querySelector<HTMLElement>(".sheet--bottom.poi-sheet")
          : null;
      const paddingBottom =
        container && sheet
          ? unobstructedBottomPadding(
              container.getBoundingClientRect(),
              sheet.getBoundingClientRect(),
            )
          : 0;
      currentMap.flyTo({
        center: [focusPoi.lon, focusPoi.lat],
        zoom: Math.max(currentMap.getZoom(), 13),
        padding: { top: 0, right: 0, bottom: paddingBottom, left: 0 },
        essential: true,
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [focusPoi, styleReady]);

  // When selected or collected state changes, re-render clusters (update styles)
  useEffect(() => {
    if (!mapRef.current) return;
    const z = Math.floor(mapRef.current.getZoom());
    updateClustersRef.current(z);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, visitedIds, categoryColors]);

  // Snap north only when mode/lock changes, not on every heading update.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReady) return;
    if (!rotateMap || rotationLocked) map.setBearing(0);
  }, [rotateMap, rotationLocked, styleReady]);

  // Heading-up mode follows compass updates without resetting manual rotation.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReady) return;
    if (!rotateMap || rotationLocked) return;
    if (heading == null) {
      map.setBearing(0);
      return;
    }
    map.setBearing(heading);
  }, [heading, rotateMap, rotationLocked, styleReady]);

  // Compass rotation lock: snap north, block manual rotate/twist, keep zoom.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReady) return;
    if (rotationLocked) {
      map.setBearing(0);
      map.dragRotate.disable();
      map.touchZoomRotate.disableRotation();
      return;
    }
    map.dragRotate.enable();
    map.touchZoomRotate.enableRotation();
  }, [rotationLocked, styleReady]);

  // Keep the native MapLibre compass button synced with the rotation lock.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const button = container.querySelector<HTMLButtonElement>(".maplibregl-ctrl-compass");
    if (!button) return;
    button.setAttribute("aria-pressed", rotationLocked ? "true" : "false");
    button.classList.toggle("maplibregl-ctrl-compass--active", rotationLocked);
    if (compassLabel) {
      button.setAttribute("aria-label", compassLabel);
      button.setAttribute("title", compassLabel);
    }
  }, [rotationLocked, compassLabel, styleReady]);

  // Follow mode centers on live fixes. The first fix may zoom in, then pan
  // without changing the user's zoom while the lock remains active.
  useEffect(() => {
    if (!mapRef.current || !styleReady) return;
    const map = mapRef.current;
    if (following && !prevFollowingRef.current) {
      zoomOnNextFollowRef.current = true;
    }
    prevFollowingRef.current = following;
    if (!following || !userPosition) return;
    const zoomOnce = zoomOnNextFollowRef.current;
    zoomOnNextFollowRef.current = false;
    map.easeTo({
      center: [userPosition.lon, userPosition.lat],
      zoom: zoomOnce ? Math.max(mapRef.current.getZoom(), 14) : map.getZoom(),
      duration: zoomOnce ? 400 : 250,
      essential: true,
    });
  }, [following, userPosition, styleReady]);

  // Selection or fix-position editing takes over the map before first fix.
  useEffect(() => {
    if (selectedId != null || fixPosition) {
      autoCenterBlockedRef.current = true;
    }
  }, [selectedId, fixPosition]);

  // Startup auto-locate centers once on the first fix without entering follow mode.
  useEffect(() => {
    if (!mapRef.current || !styleReady || !userPosition) return;
    if (autoCenteredRef.current) return;
    autoCenteredRef.current = true;
    if (following || autoCenterBlockedRef.current) return;
    mapRef.current.easeTo({
      center: [userPosition.lon, userPosition.lat],
      zoom: Math.max(mapRef.current.getZoom(), 14),
      duration: 400,
      essential: true,
    });
  }, [userPosition, following, styleReady]);

  function updateClusters(zoom: number) {
    if (!mapRef.current) return;
    // Use global bbox so markers persist across pan and move continuously via Marker update on move.
    // Viewport culling via getClusters(bbox, zoom) caused discrete pop when panning across tile boundaries.
    // Global bbox keeps all points clustered globally; off-screen markers are positioned outside viewport but still move continuously.
    // For hobby scale (<5k) this is fine. For larger scale, use buffered viewport (e.g., expand bounds by 50%).
    const bbox: [number, number, number, number] = [-180, -85, 180, 85];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const clusters: any[] = (clusterRef.current as any).getClusters(bbox, zoom);
    // Diff to keep existing markers for continuous movement; only cluster threshold (zoom) causes discrete change
    const newKeys = new Set<string>();
    const toCreate: any[] = [];

    for (const cluster of clusters) {
      const isCluster = cluster.properties.cluster as boolean | undefined;
      const key = isCluster
        ? `cluster-${cluster.properties.cluster_id as number}`
        : `poi-${cluster.properties.id as number}`;
      newKeys.add(key);
      const existing = markersMapRef.current.get(key);
      if (existing) {
        const [lon, lat] = cluster.geometry.coordinates as [number, number];
        existing.setLngLat([lon, lat]);
        if (isCluster) {
          const count = cluster.properties.point_count as number;
          const abbrev = cluster.properties.point_count_abbreviated as string | number;
          const el = existing.getElement();
          const newText = String(abbrev ?? count);
          if (el.textContent !== newText) el.textContent = newText;
        } else {
          const props = cluster.properties as { id: number; category_slug: string; name: string };
          const isSelected = selectedIdRef.current === props.id;
          const isCollected = visitedIdsRef.current?.has(props.id) ?? false;
          const el = existing.getElement();
          const hasCollected = el.classList.contains("poi-marker--collected");
          const hasSelected = el.classList.contains("poi-marker--selected");
          const desiredColor =
            categoryColorsRef.current[props.category_slug] ?? "#1e40af";
          const hasColor = el.dataset.categoryColor === desiredColor;
          if (hasCollected !== isCollected || hasSelected !== isSelected || !hasColor) {
            // style changed, recreate marker to update colors/badge
            existing.remove();
            markersMapRef.current.delete(key);
            toCreate.push(cluster);
          }
        }
      } else {
        toCreate.push(cluster);
      }
    }

    // remove old markers not in new set
    for (const [key, marker] of markersMapRef.current.entries()) {
      if (!newKeys.has(key)) {
        marker.remove();
        markersMapRef.current.delete(key);
      }
    }

    for (const cluster of clusters) {
      const isClusterCheck = cluster.properties.cluster as boolean | undefined;
      const keyCheck = isClusterCheck
        ? `cluster-${cluster.properties.cluster_id as number}`
        : `poi-${cluster.properties.id as number}`;
      if (!toCreate.some((c) => {
        const ic = c.properties.cluster as boolean | undefined;
        const kc = ic ? `cluster-${c.properties.cluster_id as number}` : `poi-${c.properties.id as number}`;
        return kc === keyCheck;
      })) {
        continue;
      }
      const [lon, lat] = cluster.geometry.coordinates as [number, number];
      const isCluster = cluster.properties.cluster as boolean | undefined;
      if (isCluster) {
        const count = cluster.properties.point_count as number;
        const abbrev = cluster.properties.point_count_abbreviated as string | number;
        const el = document.createElement("div");
        el.className = "cluster-marker";
        el.textContent = String(abbrev ?? count);
        // dynamic size
        const size = count < 10 ? 36 : count < 50 ? 44 : 52;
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
          let expansionZoom: number;
          try {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            expansionZoom = (clusterRef.current as any).getClusterExpansionZoom(
              cluster.properties.cluster_id,
            ) as number;
          } catch {
            expansionZoom = nextZoomForCluster(mapRef.current?.getZoom() ?? 7);
          }
          if (!Number.isFinite(expansionZoom)) {
            expansionZoom = nextZoomForCluster(mapRef.current?.getZoom() ?? 7);
          }
          mapRef.current?.easeTo({ center: [lon, lat], zoom: expansionZoom, duration: 400 });
        });
        const marker = new maplibregl.Marker({ element: el }).setLngLat([lon, lat]).addTo(mapRef.current);
        markersMapRef.current.set(keyCheck, marker);
      } else {
        const props = cluster.properties as { id: number; category_slug: string; name: string };
        const poi = poiMapRef.current.get(props.id);
        const cat = props.category_slug as string;
        const el = document.createElement("div");
        const isSelected = selectedIdRef.current === props.id;
        const isCollected = visitedIdsRef.current?.has(props.id) ?? false;
        const baseColor = categoryColorsRef.current[cat] ?? "#1e40af";
        const badge = markerBadge(cat, baseColor);
        // Circular brand badge with a white ring. Selected uses an amber ring,
        // collected keeps a green ring plus a check badge per §9.4.
        el.className = `poi-marker poi-marker--${cat} ${badge.className}${isSelected ? " poi-marker--selected" : ""}${isCollected ? " poi-marker--collected" : " poi-marker--not-collected"}`;
        el.dataset.categoryColor = baseColor;
        el.style.width = "40px";
        el.style.height = "40px";
        el.style.borderRadius = "50%";
        el.style.background = badge.background;
        el.style.border = "2px solid white";
        // No overflow clip: the collected check badge sits outside the circle.
        if (isSelected) {
          el.style.boxShadow = "0 0 0 3px rgba(245,158,11,0.65), 0 2px 8px rgba(0,0,0,0.3)";
          el.style.opacity = "1";
          el.style.zIndex = "2";
        } else if (isCollected) {
          el.style.boxShadow = "0 0 0 3px #16a34a, 0 2px 6px rgba(0,0,0,0.3)";
          // No inline opacity here: map.css mutes the generic badge variant.
        } else {
          el.style.boxShadow = "0 2px 6px rgba(0,0,0,0.3)";
          el.style.opacity = "0.9";
        }
        el.style.display = "flex";
        el.style.alignItems = "center";
        el.style.justifyContent = "center";
        el.style.cursor = "pointer";
        el.style.fontSize = "16px";
        el.style.color = "white";
        el.title = poi?.properties.name ?? props.name;
        if (isCollected) {
          el.setAttribute("aria-label", `${poi?.properties.name ?? props.name} - collected`);
        } else {
          el.setAttribute("aria-label", `${poi?.properties.name ?? props.name} - not collected`);
        }
        el.innerHTML = badge.html;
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
          const full = poi ?? (poiMapRef.current.get(props.id) as PoiFeature | undefined);
          if (full) onSelect(full);
          else {
            // fallback create minimal feature
            const fallback: PoiFeature = {
              type: "Feature",
              geometry: { type: "Point", coordinates: [lon, lat] },
              properties: {
                id: props.id,
                slug: null,
                name: props.name,
                category_id: 0,
                category_slug: cat,
                source: "",
                confidence: "high",
                status: "published",
                metadata: {},
              },
              id: props.id,
            };
            onSelect(fallback);
          }
        });
        const marker = new maplibregl.Marker({ element: el }).setLngLat([lon, lat]).addTo(mapRef.current);
        markersMapRef.current.set(keyCheck, marker);
      }
    }
    // keep array ref in sync for legacy cleanup
    markersRef.current = Array.from(markersMapRef.current.values());
  }
  // keep ref in sync so handleMoveEnd (created once) always calls latest impl that reads refs
  updateClustersRef.current = updateClusters;

  return (
    <div
      ref={containerRef}
      className={`map-container${fixPosition ? " map-container--fixing" : ""}`}
      style={{ width: "100%", height: "100%" }}
      data-testid="map-container"
    />
  );
}
