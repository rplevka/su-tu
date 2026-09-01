import { useEffect, useRef } from "react";
import maplibregl from "maplibre-gl";
import Supercluster from "supercluster";
import "maplibre-gl/dist/maplibre-gl.css";
import type { PoiFeature } from "../lib/api";
import { CZ_CENTER, CZ_ZOOM, bboxFromMapBounds, circlePolygon } from "../lib/map";
import type { GeoPosition } from "../hooks/useGeolocation";

type MapViewProps = {
  pois: PoiFeature[];
  selectedId: number | null;
  onSelect: (poi: PoiFeature) => void;
  userPosition: GeoPosition | null;
  onBoundsChange: (bbox: string, center: [number, number], zoom: number) => void;
  initialCenter?: [number, number];
  initialZoom?: number;
};

export function MapView({
  pois,
  selectedId,
  onSelect,
  userPosition,
  onBoundsChange,
  initialCenter = CZ_CENTER,
  initialZoom = CZ_ZOOM,
}: MapViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markersRef = useRef<maplibregl.Marker[]>([]);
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

  // Init map
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const styleUrl =
      (import.meta as unknown as { env: Record<string, string | undefined> }).env
        ?.VITE_MAP_STYLE || "https://demotiles.maplibre.org/style.json";

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: styleUrl,
      center: initialCenter,
      zoom: initialZoom,
    });

    map.addControl(new maplibregl.NavigationControl(), "top-right");

    mapRef.current = map;

    const handleMoveEnd = () => {
      if (!mapRef.current) return;
      const bounds = mapRef.current.getBounds();
      const z = Math.floor(mapRef.current.getZoom());
      const bbox = bboxFromMapBounds(bounds);
      const c = mapRef.current.getCenter();
      onBoundsChange(bbox, [c.lng, c.lat], z);
      updateClusters(z, bounds);
    };

    map.on("load", () => {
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
      handleMoveEnd();
    });
    map.on("moveend", handleMoveEnd);

    return () => {
      // cleanup markers
      for (const m of markersRef.current) m.remove();
      markersRef.current = [];
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Update supercluster when pois change
  useEffect(() => {
    const points: GeoJSON.Feature<GeoJSON.Point, { id: number; category_slug: string; name: string }> [] = pois.map((f) => ({
      type: "Feature",
      geometry: f.geometry,
      properties: {
        id: f.properties.id,
        category_slug: f.properties.category_slug,
        name: f.properties.name,
      },
    }));
    // load expects array
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (clusterRef.current as any).load(points);
    poiMapRef.current = new Map(pois.map((f) => [f.properties.id, f]));
    if (mapRef.current) {
      const b = mapRef.current.getBounds();
      const z = Math.floor(mapRef.current.getZoom());
      updateClusters(z, b);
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

  useEffect(() => {
    if (!mapRef.current) return;
    const map = mapRef.current;

    // Ensure source exists (might not be ready if map not loaded)
    const ensureSource = () => {
      if (!map.getSource("user-accuracy")) {
        map.addSource("user-accuracy", {
          type: "geojson",
          data: { type: "FeatureCollection", features: [] },
        });
        map.addLayer({
          id: "user-accuracy-fill",
          type: "fill",
          source: "user-accuracy",
          paint: { "fill-color": "#3b82f6", "fill-opacity": 0.15 },
        });
        map.addLayer({
          id: "user-accuracy-line",
          type: "line",
          source: "user-accuracy",
          paint: { "line-color": "#3b82f6", "line-width": 1, "line-opacity": 0.6 },
        });
      }
    };

    if (!userPosition) {
      // clear
      if (userMarkerRef.current) {
        userMarkerRef.current.remove();
        userMarkerRef.current = null;
      }
      if (map.getSource("user-accuracy")) {
        const src = map.getSource("user-accuracy") as maplibregl.GeoJSONSource;
        src.setData({ type: "FeatureCollection", features: [] });
      }
      return;
    }

    const lngLat: [number, number] = [userPosition.lon, userPosition.lat];
    ensureSource();
    // update accuracy circle
    const acc = userPosition.accuracy;
    if (map.getSource("user-accuracy")) {
      const src = map.getSource("user-accuracy") as maplibregl.GeoJSONSource;
      const poly = circlePolygon(lngLat[0], lngLat[1], Math.min(acc, 200));
      src.setData({ type: "FeatureCollection", features: [poly] });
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
  }, [userPosition]);

  // When selected changes, re-render clusters to highlight selection
  useEffect(() => {
    if (!mapRef.current) return;
    const b = mapRef.current.getBounds();
    const z = Math.floor(mapRef.current.getZoom());
    updateClusters(z, b);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId]);

  // Center on user when userPosition changes externally should fly
  useEffect(() => {
    if (!mapRef.current || !userPosition) return;
    // Only fly if user explicitly located: check if map center far
    // Do immediate fly once per locate update
    mapRef.current.flyTo({ center: [userPosition.lon, userPosition.lat], zoom: 14, essential: true });
  }, [userPosition]);

  function updateClusters(zoom: number, bounds: maplibregl.LngLatBounds) {
    if (!mapRef.current) return;
    const bbox: [number, number, number, number] = [
      bounds.getWest(),
      bounds.getSouth(),
      bounds.getEast(),
      bounds.getNorth(),
    ];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const clusters: any[] = (clusterRef.current as any).getClusters(bbox, zoom);
    // clear previous
    for (const m of markersRef.current) m.remove();
    markersRef.current = [];

    for (const cluster of clusters) {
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
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const expansionZoom = (clusterRef.current as any).getClusterExpansionZoom(
            cluster.properties.cluster_id,
          ) as number;
          mapRef.current?.easeTo({ center: [lon, lat], zoom: expansionZoom, duration: 400 });
        });
        const marker = new maplibregl.Marker({ element: el }).setLngLat([lon, lat]).addTo(mapRef.current);
        markersRef.current.push(marker);
      } else {
        const props = cluster.properties as { id: number; category_slug: string; name: string };
        const poi = poiMapRef.current.get(props.id);
        const cat = props.category_slug as string;
        const el = document.createElement("div");
        const isSelected = selectedId === props.id;
        el.className = `poi-marker poi-marker--${cat}${isSelected ? " poi-marker--selected" : ""}`;
        const color = cat === "soutok" ? "#1e40af" : "#0e7490";
        const bg = isSelected ? "#f59e0b" : color;
        el.style.width = "28px";
        el.style.height = "28px";
        el.style.borderRadius = "50%";
        el.style.background = bg;
        el.style.border = "2px solid white";
        el.style.boxShadow = isSelected ? "0 0 0 3px rgba(245,158,11,0.5), 0 2px 8px rgba(0,0,0,0.3)" : "0 2px 6px rgba(0,0,0,0.3)";
        el.style.display = "flex";
        el.style.alignItems = "center";
        el.style.justifyContent = "center";
        el.style.cursor = "pointer";
        el.style.fontSize = "14px";
        el.style.color = "white";
        el.title = poi?.properties.name ?? props.name;
        // icon text: S for soutok, P for pramen
        el.textContent = cat === "soutok" ? "≋" : "💧";
        // For soutok use merging arrows unicode, pramen droplet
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
        markersRef.current.push(marker);
      }
    }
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
