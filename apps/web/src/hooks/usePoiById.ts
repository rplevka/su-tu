import { useQuery } from "@tanstack/react-query";
import { fetchPoiById } from "../lib/api";

/**
 * Single POI for deep links from GET /pois/{id} per §13.1.
 * Disabled without an id so an empty ?poi= param never requests /pois/null.
 */
export function usePoiById(id: number | null, enabled = true) {
  return useQuery({
    queryKey: ["pois", "byId", id],
    queryFn: () => fetchPoiById(id!),
    enabled: enabled && id != null,
    staleTime: 5 * 60 * 1000,
    retry: 1,
  });
}
