import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { fetchAllPois, isBboxUsable, type FetchPoisParams } from "../lib/api";

export function usePois(
  params: FetchPoisParams & { enabled?: boolean; pageSize?: number; maxPages?: number },
) {
  const { bbox, category, search, limit, offset, status, enabled = true, pageSize, maxPages } =
    params;
  // If bbox is provided but too large (>2deg per §13.3), omit it to avoid 422
  // and fall back to global loading; otherwise keep the viewport bbox request.
  const effectiveBbox = bbox && isBboxUsable(bbox) ? bbox : undefined;
  const size = pageSize ?? limit ?? 100;
  // keep original bbox in key for caching distinct views? Use effective only
  return useQuery({
    queryKey: ["pois", effectiveBbox ?? "global", category ?? "all", search ?? "", size, offset ?? 0, status ?? "published", "all"],
    queryFn: () =>
      fetchAllPois({
        bbox: effectiveBbox,
        category: category ?? undefined,
        search: search ?? undefined,
        limit: size,
        offset: offset ?? 0,
        status: status ?? "published",
        pageSize: size,
        maxPages,
      }),
    staleTime: 5 * 60 * 1000,
    gcTime: 10 * 60 * 1000,
    enabled,
    retry: 1,
    placeholderData: keepPreviousData,
  });
}
