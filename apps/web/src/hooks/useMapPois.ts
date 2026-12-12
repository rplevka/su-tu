import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { fetchPoiMap, type CollectedFilter } from "../lib/api";
import { useDebouncedValue } from "./useDebouncedValue";

export type UseMapPoisParams = {
  bbox: string | null | undefined;
  zoom: number;
  category?: string | null;
  collected?: CollectedFilter | null;
  enabled?: boolean;
};

/**
 * Viewport bbox validity for /pois/map per §13.1.
 * Rejects wrapped or inverted viewports MapLibre can report, but unlike the
 * old full-load path it keeps wide zooms valid - the map endpoint is meant
 * for whole-country views. An invalid viewport disables the query instead of
 * sending a 422, so the map simply shows no POIs until the view is sane.
 */
function isMapBboxValid(bbox: string): boolean {
  if (!bbox) return false;
  const parts = bbox.split(",").map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return false;
  const [minLon, minLat, maxLon, maxLat] = parts;
  if (minLon >= maxLon || minLat >= maxLat) return false;
  if (minLon < -180 || maxLon > 180 || minLat < -90 || maxLat > 90) return false;
  return true;
}

/**
 * Viewport POIs or clusters from GET /pois/map per §10 + §13.1.
 * Debounces one string so bbox and zoom settle together: debouncing an
 * object would see a new identity every render and reset the timer forever.
 */
export function useMapPois({
  bbox,
  zoom,
  category,
  collected,
  enabled = true,
}: UseMapPoisParams) {
  const viewportKey = bbox ? `${bbox}|${zoom}` : "";
  const debouncedViewport = useDebouncedValue(viewportKey, 250);
  const separator = debouncedViewport.lastIndexOf("|");
  const debouncedBbox = separator >= 0 ? debouncedViewport.slice(0, separator) : "";
  const debouncedZoom = separator >= 0 ? Number(debouncedViewport.slice(separator + 1)) : 0;

  return useQuery({
    queryKey: [
      "pois",
      "map",
      debouncedBbox,
      debouncedZoom,
      category ?? "all",
      collected ?? "all",
    ],
    queryFn: () =>
      fetchPoiMap({ bbox: debouncedBbox, zoom: debouncedZoom, category, collected }),
    enabled: enabled && !!debouncedBbox && isMapBboxValid(debouncedBbox),
    staleTime: 5 * 60 * 1000,
    gcTime: 10 * 60 * 1000,
    placeholderData: keepPreviousData,
    retry: 1,
  });
}
