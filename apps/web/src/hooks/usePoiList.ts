import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { fetchPoisNear, type CollectedFilter } from "../lib/api";

export type UsePoiListParams = {
  lat: number;
  lon: number;
  category?: string | null;
  collected?: CollectedFilter | null;
  enabled?: boolean;
};

/**
 * Nearest POIs for the list view from GET /pois/near per §13.1.
 * Keeps the previous page while a new position loads so the list never
 * flashes empty during geolocation updates.
 */
export function usePoiList({
  lat,
  lon,
  category,
  collected,
  enabled = true,
}: UsePoiListParams) {
  return useQuery({
    queryKey: [
      "pois",
      "near",
      lat.toFixed(5),
      lon.toFixed(5),
      category ?? "all",
      collected ?? "all",
    ],
    queryFn: () =>
      fetchPoisNear({ lat, lon, radiusM: 500000, limit: 100, category, collected }),
    enabled,
    staleTime: 5 * 60 * 1000,
    placeholderData: keepPreviousData,
    retry: 1,
  });
}
