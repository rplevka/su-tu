import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { fetchPois, isBboxUsable, type FetchPoisParams } from "../lib/api";

export function usePois(params: FetchPoisParams & { enabled?: boolean }) {
  const { bbox, category, search, limit, offset, status, enabled = true } = params;
  // If bbox is provided but too large (>2deg per §13.3), omit it to avoid 422
  // and fetch globally limited; caller passes limit=100
  const effectiveBbox = bbox && isBboxUsable(bbox) ? bbox : undefined;
  // keep original bbox in key for caching distinct views? Use effective only
  return useQuery({
    queryKey: ["pois", effectiveBbox ?? "global", category ?? "all", search ?? "", limit ?? 100, offset ?? 0, status ?? "published"],
    queryFn: () =>
      fetchPois({
        bbox: effectiveBbox,
        category: category ?? undefined,
        search: search ?? undefined,
        limit: limit ?? 100,
        offset: offset ?? 0,
        status: status ?? "published",
      }),
    staleTime: 5 * 60 * 1000,
    gcTime: 10 * 60 * 1000,
    enabled,
    retry: 1,
    placeholderData: keepPreviousData,
  });
}
