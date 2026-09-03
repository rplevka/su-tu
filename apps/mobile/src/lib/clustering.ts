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
