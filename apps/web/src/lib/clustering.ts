/**
 * Client-side clustering for launch volume per §9.2 + §10.
 *
 * Pure helpers with no maplibre deps so vitest can import this file
 * without a DOM. MapView keeps supercluster for rendering; this module
 * provides a dependency-free grid fallback plus thin supercluster
 * wrappers so tests can prove the full 1605-POI dataset stays
 * interactive without network calls.
 *
 * Grid groups POIs into screen-space cells sized from the visible
 * region deltas. Tap on a cluster zooms in, tap on a POI opens detail.
 */

import Supercluster from "supercluster";

export type ClusterRegion = {
  latitude: number;
  longitude: number;
  latitudeDelta: number;
  longitudeDelta: number;
};

export type ClusterablePoi = {
  geometry: { coordinates: [number, number] };
  properties: { id: number; category_slug: string };
};

export type SingleItem<T extends ClusterablePoi> = {
  kind: "poi";
  poi: T;
};

export type ClusterItem = {
  kind: "cluster";
  id: string;
  latitude: number;
  longitude: number;
  count: number;
  memberIds: number[];
  collectedCount: number;
  allCollected: boolean;
};

export type ClusterResult<T extends ClusterablePoi> = SingleItem<T> | ClusterItem;

export type ClusterOptions = {
  visitedIds?: Set<number> | number[] | null;
};

/** Keep category filter behavior - null means all categories. */
export function filterPoisByCategory<T extends ClusterablePoi>(
  pois: T[],
  activeCategory: string | null | undefined,
): T[] {
  if (!activeCategory) return pois;
  return pois.filter((p) => p.properties.category_slug === activeCategory);
}

/** Keep collected filter behavior - null/"all" means no filtering. */
export function filterPoisByCollected<T extends ClusterablePoi>(
  pois: T[],
  collected: "all" | "collected" | "not_collected" | null | undefined,
  visitedIds: Set<number> | null | undefined,
): T[] {
  if (!collected || collected === "all" || !visitedIds) return pois;
  if (collected === "collected") return pois.filter((p) => visitedIds.has(p.properties.id));
  return pois.filter((p) => !visitedIds.has(p.properties.id));
}

/** Convert visible region to bbox string minLon,minLat,maxLon,maxLat per §13.3. */
export function bboxFromRegion(region: ClusterRegion): string {
  const minLat = region.latitude - region.latitudeDelta / 2;
  const maxLat = region.latitude + region.latitudeDelta / 2;
  const minLon = region.longitude - region.longitudeDelta / 2;
  const maxLon = region.longitude + region.longitudeDelta / 2;
  const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
  return [
    clamp(minLon, -180, 180).toFixed(5),
    clamp(minLat, -90, 90).toFixed(5),
    clamp(maxLon, -180, 180).toFixed(5),
    clamp(maxLat, -90, 90).toFixed(5),
  ].join(",");
}

/** Parse a bbox string back to numeric tuple. Returns null on invalid input. */
export function parseBbox(bbox: string): [number, number, number, number] | null {
  const parts = bbox.split(",").map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return null;
  const [minLon, minLat, maxLon, maxLat] = parts;
  if (minLon >= maxLon || minLat >= maxLat) return null;
  return [minLon, minLat, maxLon, maxLat];
}

/** Pure bbox pre-filter - keeps POIs inside the given bbox string. */
export function filterPoisByBbox<T extends ClusterablePoi>(pois: T[], bbox: string): T[] {
  const parsed = parseBbox(bbox);
  if (!parsed) return pois;
  const [minLon, minLat, maxLon, maxLat] = parsed;
  return pois.filter((p) => {
    const [lon, lat] = p.geometry.coordinates;
    return lon >= minLon && lon <= maxLon && lat >= minLat && lat <= maxLat;
  });
}

/**
 * Grid-cluster POIs for the given region.
 * Cell size is a fraction of the visible deltas so wide regions
 * collapse launch volume into few markers and tight zooms resolve
 * to single POIs. Runs in O(n) and keeps every input POI covered.
 */
export function clusterPois<T extends ClusterablePoi>(
  pois: T[],
  region: ClusterRegion,
  options?: ClusterOptions,
): ClusterResult<T>[] {
  const frac = 0.25;
  const cellLon = Math.max(region.longitudeDelta * frac, 0.00001);
  const cellLat = Math.max(region.latitudeDelta * frac, 0.00001);
  const visited = options?.visitedIds;
  const visitedSet = visited instanceof Set ? visited : visited ? new Set(visited) : null;

  const cells = new Map<string, { pois: T[]; sumLat: number; sumLon: number }>();
  for (const poi of pois) {
    const coords = poi.geometry.coordinates;
    const lon = coords[0];
    const lat = coords[1];
    const gx = Math.floor((lon + 180) / cellLon);
    const gy = Math.floor((lat + 90) / cellLat);
    const key = `${gx}:${gy}`;
    const cell = cells.get(key);
    if (cell) {
      cell.pois.push(poi);
      cell.sumLat += lat;
      cell.sumLon += lon;
    } else {
      cells.set(key, { pois: [poi], sumLat: lat, sumLon: lon });
    }
  }

  const out: ClusterResult<T>[] = [];
  for (const [key, cell] of cells) {
    if (cell.pois.length === 1) {
      out.push({ kind: "poi", poi: cell.pois[0] });
    } else {
      const n = cell.pois.length;
      let collectedCount = 0;
      const memberIds: number[] = new Array(n);
      for (let i = 0; i < n; i++) {
        const id = cell.pois[i].properties.id;
        memberIds[i] = id;
        if (visitedSet && visitedSet.has(id)) collectedCount += 1;
      }
      out.push({
        kind: "cluster",
        id: `c-${key}-${n}`,
        latitude: cell.sumLat / n,
        longitude: cell.sumLon / n,
        count: n,
        memberIds,
        collectedCount,
        allCollected: visitedSet ? collectedCount === n : false,
      });
    }
  }
  return out;
}

/** Next region when tapping a cluster - halve deltas centered on cluster. */
export function nextRegionForCluster(
  cluster: ClusterItem,
  region: ClusterRegion,
): ClusterRegion {
  return {
    latitude: cluster.latitude,
    longitude: cluster.longitude,
    latitudeDelta: Math.max(region.latitudeDelta / 2, 0.01),
    longitudeDelta: Math.max(region.longitudeDelta / 2, 0.01),
  };
}

/** Next maplibre zoom when tapping a cluster - at least +1, capped at 16. */
export function nextZoomForCluster(currentZoom: number): number {
  return Math.min(Math.floor(currentZoom) + 2, 16);
}

// ---------------------------------------------------------------------------
// Supercluster wrappers used by MapView (§10: client-side supercluster).
// Kept thin so tests can time the exact render path MapView uses:
// load once, then getClusters(bbox, zoom) per region update.
// ---------------------------------------------------------------------------

export type SuperclusterPointProps = {
  id: number;
  category_slug: string;
  name: string;
};

export type SuperclusterPoint = GeoJSON.Feature<GeoJSON.Point, SuperclusterPointProps>;

export function toSuperclusterPoints<T extends ClusterablePoi & { properties: { name?: unknown } }>(
  pois: T[],
): SuperclusterPoint[] {
  return pois.map((p) => ({
    type: "Feature" as const,
    geometry: { type: "Point" as const, coordinates: p.geometry.coordinates as [number, number] },
    properties: {
      id: p.properties.id,
      category_slug: p.properties.category_slug,
      name: String((p.properties as Record<string, unknown>).name ?? `#${p.properties.id}`),
    },
  }));
}

export type ClusterIndex = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  getClusters: (bbox: [number, number, number, number], zoom: number) => any[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  getClusterExpansionZoom: (clusterId: number) => number;
};

/** Build a supercluster index over the given POIs (MapView render path). */
export function createClusterIndex<T extends ClusterablePoi & { properties: { name?: unknown } }>(
  pois: T[],
  opts?: { radius?: number; maxZoom?: number; minPoints?: number },
): ClusterIndex {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const Cls = Supercluster as unknown as new (opts: any) => ClusterIndex & {
    load: (points: SuperclusterPoint[]) => void;
  };
  const index = new Cls({
    radius: opts?.radius ?? 50,
    maxZoom: opts?.maxZoom ?? 16,
    minPoints: opts?.minPoints ?? 2,
  });
  index.load(toSuperclusterPoints(pois));
  return index;
}

/** Convenience for tests: index once, query 20 bbox/zoom pairs via callback. */
export function queryClustersForBboxZoom(
  index: ClusterIndex,
  bbox: string,
  zoom: number,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
): any[] {
  const parsed = parseBbox(bbox);
  const bounds: [number, number, number, number] = parsed ?? [-180, -85, 180, 85];
  return index.getClusters(bounds, Math.max(0, Math.min(16, Math.floor(zoom))));
}

/** Compute p95 of a sample list. */
export function p95Of(samples: number[]): number {
  if (samples.length === 0) return 0;
  const ordered = [...samples].sort((a, b) => a - b);
  const idx = Math.max(0, Math.ceil(0.95 * ordered.length) - 1);
  return ordered[idx];
}

export type HistoryVisit = {
  id: number;
  poi_id: number;
  visited_at?: string | null;
  distance_m?: number | null;
};

export type HistoryPoi = {
  properties: { id: number; name?: unknown };
};

export type HistoryEntry = {
  poiId: number;
  name: string;
  visitedAt: string | null;
  distanceM: number | null;
  visit: HistoryVisit;
};

function historyTimeValue(visitedAt: string | null): number {
  if (!visitedAt) return Number.NEGATIVE_INFINITY;
  const t = Date.parse(visitedAt);
  return Number.isNaN(t) ? Number.NEGATIVE_INFINITY : t;
}

/**
 * Join already fetched visits with the already loaded POI set in memory.
 * Resolves each visit to its POI name from the in-memory POI set first and
 * falls back to a POI id label when the POI is not loaded. Orders
 * newest-first by visited_at with missing dates last. Pure and network-free
 * so rendering history never triggers a request.
 */
export function buildVisitHistory<TVisit extends HistoryVisit, TPoi extends HistoryPoi>(
  visits: TVisit[] | null | undefined,
  pois: TPoi[] | null | undefined,
): Array<HistoryEntry & { visit: TVisit }> {
  if (!visits || !Array.isArray(visits)) return [];
  const names = new Map<number, string>();
  if (Array.isArray(pois)) {
    for (const poi of pois) {
      const id = (poi as TPoi | undefined)?.properties?.id;
      if (typeof id !== "number" || Number.isNaN(id)) continue;
      if (names.has(id)) continue;
      const rawName = (poi as TPoi)?.properties?.name;
      if (typeof rawName === "string" && rawName.length > 0) {
        names.set(id, rawName);
      }
    }
  }
  const entries = visits.map((visit) => {
    const poiId = visit.poi_id;
    const name = names.get(poiId) ?? `POI ${poiId}`;
    const visitedAt =
      typeof visit.visited_at === "string" && visit.visited_at.length > 0
        ? visit.visited_at
        : null;
    const distanceM =
      typeof visit.distance_m === "number" && Number.isFinite(visit.distance_m)
        ? visit.distance_m
        : null;
    return { poiId, name, visitedAt, distanceM, visit };
  });
  entries.sort((a, b) => {
    const ta = historyTimeValue(a.visitedAt);
    const tb = historyTimeValue(b.visitedAt);
    if (ta !== tb) return tb - ta;
    return b.visit.id - a.visit.id;
  });
  return entries;
}

/** Alias for the visit history join - same as buildVisitHistory. */
export const joinVisitsWithPois = buildVisitHistory;
