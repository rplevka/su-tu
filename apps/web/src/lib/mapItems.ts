/**
 * Item mapping for the server-side map response per §10 + §13.1.
 *
 * GET /pois/map answers points or grid clusters depending on zoom. MapPage
 * and MapView work on one flat item list, so this pure module maps the
 * response once and resolves a deep-linked POI id against the loaded items
 * with a fetched feature as fallback. No network, no React.
 */

import type { PoiFeature, PoiMapResponse } from "./api";

export type MapClusterItem = {
  kind: "cluster";
  id: string;
  lon: number;
  lat: number;
  count: number;
  categoryCounts: Record<string, number>;
};

export type MapPoiItem = {
  kind: "poi";
  feature: PoiFeature;
};

export type MapItem = MapClusterItem | MapPoiItem;

/** Map a /pois/map response to flat cluster and POI items. */
export function mapResponseToItems(response: PoiMapResponse): MapItem[] {
  if (response.mode === "clusters") {
    return response.features.map((feature) => ({
      kind: "cluster",
      id: feature.properties.cell_id,
      lon: feature.geometry.coordinates[0],
      lat: feature.geometry.coordinates[1],
      count: feature.properties.count,
      categoryCounts: feature.properties.category_counts,
    }));
  }
  return response.features.map((feature) => ({ kind: "poi", feature }));
}

/**
 * Resolve the selected feature for a deep link.
 * Prefer the already loaded item so selection works offline, fall back to a
 * separately fetched feature when the POI is outside the viewport.
 */
export function resolveSelectedPoi(
  poiId: number | null,
  items: MapItem[],
  fetched: PoiFeature | null | undefined,
): PoiFeature | null {
  if (poiId == null) return null;
  for (const item of items) {
    if (item.kind === "poi" && item.feature.properties.id === poiId) {
      return item.feature;
    }
  }
  return fetched ?? null;
}
