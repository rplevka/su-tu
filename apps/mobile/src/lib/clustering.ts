/**
 * Client-side grid clustering for launch volume per 9.3 + 10.
 * Pure helpers with no RN deps so node tests can import this file.
 * Grid groups POIs into screen-space cells sized from the visible
 * region deltas. Tap on a cluster zooms in, tap on a POI opens detail.
 */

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

/** Collected-state selector - "all" (or null visitedIds) means no filtering. */
export type CollectedFilter = "all" | "collected" | "not_collected";

export function filterPoisByCollected<T extends ClusterablePoi>(
  pois: T[],
  collected: CollectedFilter | string | null | undefined,
  visitedIds: Set<number> | number[] | null | undefined,
): T[] {
  if (!collected || collected === "all" || !visitedIds) return pois;
  const set = visitedIds instanceof Set ? visitedIds : new Set(visitedIds);
  if (collected === "collected") {
    return pois.filter((p) => set.has(p.properties.id));
  }
  if (collected === "not_collected") {
    return pois.filter((p) => !set.has(p.properties.id));
  }
  return pois;
}

function normalizeSearchValue(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

/** Name search - case-insensitive substring on properties.name. Empty means all. */
export function filterPoisBySearch<T extends ClusterablePoi>(
  pois: T[],
  query: string | null | undefined,
): T[] {
  if (query == null) return pois;
  const q = normalizeSearchValue(query.trim());
  if (!q) return pois;
  return pois.filter((p) => {
    const props = (p as unknown as { properties?: Record<string, unknown> }).properties;
    const name = props?.["name"];
    if (typeof name !== "string") return false;
    return normalizeSearchValue(name).includes(q);
  });
}

/** Alias kept for readability - same as filterPoisBySearch. */
export const filterPoisByName = filterPoisBySearch;

export type PoiFilters = {
  category?: string | null;
  collected?: CollectedFilter | string | null;
  search?: string | null;
  visitedIds?: Set<number> | number[] | null;
};

/**
 * Combined in-memory filter for map plus list.
 * Applies category, then collected-state, then name search in that order.
 * Pure and network-free so typing never triggers a request.
 */
export function filterPois<T extends ClusterablePoi>(pois: T[], filters: PoiFilters): T[] {
  const byCategory = filterPoisByCategory(pois, filters.category);
  const byCollected = filterPoisByCollected(byCategory, filters.collected, filters.visitedIds);
  return filterPoisBySearch(byCollected, filters.search);
}

/** Alias for the combined in-memory filter. */
export const applyPoiFilters = filterPois;

export type ListPosition = {
  lat: number;
  lon: number;
} | null | undefined;

function localHaversineMeters(
  a: { lat: number; lon: number },
  b: { lat: number; lon: number },
): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const s =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

function poiNameOf<T extends ClusterablePoi>(poi: T): string {
  const props = (poi as unknown as { properties?: Record<string, unknown> }).properties;
  const name = props?.["name"];
  return typeof name === "string" ? name : "";
}

/**
 * Order the filtered set for the List tab.
 * With a position, nearest-first by haversine (name breaks ties).
 * Without a position, by name (Czech locale, id breaks ties).
 * Returns a new array and never mutates the input.
 */
export function sortPoisForList<T extends ClusterablePoi>(
  pois: T[],
  position: ListPosition,
): T[] {
  const copy = [...pois];
  const hasPosition =
    position != null &&
    typeof position.lat === "number" &&
    typeof position.lon === "number" &&
    !Number.isNaN(position.lat) &&
    !Number.isNaN(position.lon);
  if (!hasPosition) {
    return copy.sort((a, b) => {
      const c = poiNameOf(a).localeCompare(poiNameOf(b), "cs");
      if (c !== 0) return c;
      return a.properties.id - b.properties.id;
    });
  }
  const pos = position as { lat: number; lon: number };
  const withDist = copy.map((poi) => {
    const coords = poi.geometry.coordinates;
    const d = localHaversineMeters(pos, { lat: coords[1], lon: coords[0] });
    return { poi, d, name: poiNameOf(poi) };
  });
  withDist.sort((x, y) => {
    if (x.d !== y.d) return x.d - y.d;
    const c = x.name.localeCompare(y.name, "cs");
    if (c !== 0) return c;
    return x.poi.properties.id - y.poi.properties.id;
  });
  return withDist.map((row) => row.poi);
}

/** Alias for the list ordering helper. */
export const sortPoisByDistance = sortPoisForList;

/** Convert visible region to bbox string minLon,minLat,maxLon,maxLat per 13.3. */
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
  const visitedSet =
    visited instanceof Set ? visited : visited ? new Set(visited) : null;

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
  extraNames?: Map<number, string> | Record<number, string>,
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
  if (extraNames) {
    const entries =
      extraNames instanceof Map ? extraNames.entries() : Object.entries(extraNames);
    for (const [key, value] of entries) {
      const id = typeof key === "number" ? key : Number(key);
      if (Number.isFinite(id) && typeof value === "string" && value.length > 0) {
        names.set(id, value);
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
