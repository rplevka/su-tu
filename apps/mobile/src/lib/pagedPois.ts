/**
 * Paged full-dataset loader for mobile per 10 + 13.3.
 * Pure helpers with no RN or expo deps so node tests can import this file.
 * Loads the full published dataset through the existing paged POI endpoint
 * by following limit/offset/total until all POIs are in memory.
 */

export type PagedPoiProperties = {
  id: number;
  slug?: string | null;
  name: string;
  category_slug: string;
  status?: string;
  [key: string]: unknown;
};

export type PagedPoiFeature = {
  type: "Feature";
  geometry: { type: "Point"; coordinates: [number, number] };
  properties: PagedPoiProperties;
  id?: number;
};

export type PagedFeatureCollection = {
  type: "FeatureCollection";
  features: PagedPoiFeature[];
  total: number;
  limit: number;
  offset: number;
};

export type FetchAllPoisParams = {
  bbox?: string | null;
  category?: string | null;
  status?: string;
  search?: string | null;
  limit?: number;
  offset?: number;
  pageSize?: number;
  maxPages?: number;
  onPage?: (features: PagedPoiFeature[], total: number) => void;
  shouldStop?: () => boolean;
};

export type IdFeature = {
  properties: { id: number };
};

export type PageResult<T> = {
  features: T[];
  total: number;
};

/** Merge page feature lists without duplicates by POI id (last wins). */
export function mergePoiFeaturesDeduped<T extends IdFeature>(...pages: T[][]): T[] {
  const byId = new Map<number, T>();
  for (const page of pages) {
    for (const f of page) {
      const id = (f as T | undefined)?.properties?.id;
      if (typeof id === "number" && !Number.isNaN(id)) {
        byId.set(id, f);
      }
    }
  }
  return Array.from(byId.values()).sort((a, b) => a.properties.id - b.properties.id);
}

/**
 * Generic paged loop shared by the pure fetch and the authenticated api client.
 * Follows limit/offset/total until all rows are in memory:
 * - merges pages without duplicates by POI id
 * - tolerates total growing between pages by re-reading latest total
 *   each iteration and continuing until unique count >= latest total or an
 *   empty page arrives (plus a maxPages guard against runaway growth).
 */
export async function loadAllPages<T extends IdFeature>(
  fetchPage: (limit: number, offset: number) => Promise<PageResult<T>>,
  opts: {
    pageSize: number;
    startOffset: number;
    maxPages: number;
    onPage?: (features: T[], total: number) => void;
    shouldStop?: () => boolean;
  },
): Promise<{ features: T[]; total: number }> {
  const merged = new Map<number, T>();
  let total = Number.POSITIVE_INFINITY;
  let offset = opts.startOffset;
  let pagesFetched = 0;

  while (merged.size < total && pagesFetched < opts.maxPages) {
    if (opts.shouldStop?.()) break;
    const page = await fetchPage(opts.pageSize, offset);
    const pageTotal =
      typeof page.total === "number" && Number.isFinite(page.total) ? page.total : merged.size;
    total = pageTotal;
    const features = Array.isArray(page.features) ? page.features : [];
    for (const f of features) {
      const id = (f as T | undefined)?.properties?.id;
      if (typeof id === "number" && !Number.isNaN(id)) {
        merged.set(id, f);
      }
    }
    pagesFetched += 1;
    if (opts.onPage) {
      const snapshot = Array.from(merged.values()).sort(
        (a, b) => a.properties.id - b.properties.id,
      );
      opts.onPage(snapshot, Number.isFinite(total) ? Math.max(total, snapshot.length) : snapshot.length);
    }
    if (opts.shouldStop?.()) break;
    if (features.length === 0) break;
    if (merged.size >= total) break;
    // Advance server offset by returned count so a short last page does not
    // skip rows when total grew between pages.
    offset += features.length;
  }

  const features = Array.from(merged.values()).sort(
    (a, b) => a.properties.id - b.properties.id,
  );
  const finalTotal = Number.isFinite(total) ? Math.max(total, features.length) : features.length;
  return { features, total: finalTotal };
}

/** Server allows at most 2 degrees per bbox side (design 13.3). */
export const DETAILED_VIEWPORT_MAX_SPAN_DEG = 2;

export function isDetailedViewport(bbox: string | null | undefined): boolean {
  if (!bbox) return false;
  const parts = bbox.split(",").map(Number);
  if (parts.length !== 4 || parts.some((value) => !Number.isFinite(value))) {
    return false;
  }
  const [minLon, minLat, maxLon, maxLat] = parts;
  if (maxLon <= minLon || maxLat <= minLat) return false;
  return (
    maxLon - minLon <= DETAILED_VIEWPORT_MAX_SPAN_DEG &&
    maxLat - minLat <= DETAILED_VIEWPORT_MAX_SPAN_DEG
  );
}

export function getPagedApiBase(): string {
  const envUrl =
    typeof process !== "undefined" ? process.env.EXPO_PUBLIC_API_URL : undefined;
  if (envUrl && envUrl.length > 0) {
    return envUrl.replace(/\/$/, "");
  }
  return "https://su-tu.lan.plevka.cz/api/v1";
}

/**
 * Load the full published dataset through the existing paged POI endpoint
 * per 10 + 13.3 using global fetch (no SecureStore, for pure/test use).
 * Production code with auth should use api.fetchAllPois which wraps fetchPois.
 * Keeps bbox/category/search/status params identical on every page so the
 * caller can keep the current viewport bbox request when usable and fall
 * back to global loading otherwise.
 */
export async function fetchAllPois(
  params: FetchAllPoisParams,
): Promise<PagedFeatureCollection> {
  const rawSize = params.pageSize ?? params.limit ?? 100;
  const pageSize = Math.min(Math.max(Math.floor(rawSize), 1), 100);
  const startOffset = params.offset ?? 0;
  const maxPages = params.maxPages ?? 500;

  const baseParams: Record<string, string> = {};
  if (params.bbox) baseParams["bbox"] = params.bbox;
  if (params.category) baseParams["category"] = params.category;
  baseParams["status"] = params.status ?? "published";
  if (params.search) baseParams["search"] = params.search;

  const base = getPagedApiBase();

  const fetchPage = async (limit: number, offset: number): Promise<PageResult<PagedPoiFeature>> => {
    const q = new URLSearchParams(baseParams);
    q.set("limit", String(limit));
    q.set("offset", String(offset));
    const suffix = q.toString() ? `?${q.toString()}` : "";
    const res = await fetch(`${base}/pois${suffix}`);
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(`GET /pois failed ${res.status}: ${text.slice(0, 200)}`);
    }
    const data = (await res.json()) as PagedFeatureCollection;
    return {
      features: Array.isArray(data.features) ? data.features : [],
      total: typeof data.total === "number" ? data.total : 0,
    };
  };

  const { features, total } = await loadAllPages<PagedPoiFeature>(fetchPage, {
    pageSize,
    startOffset,
    maxPages,
    onPage: params.onPage,
    shouldStop: params.shouldStop,
  });

  return {
    type: "FeatureCollection",
    features,
    total,
    limit: pageSize,
    offset: startOffset,
  };
}
