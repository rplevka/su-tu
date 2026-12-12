import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { fetchPois, type CollectedFilter } from "../lib/api";
import { useDebouncedValue } from "./useDebouncedValue";

export type UsePoiSearchParams = {
  search: string;
  category?: string | null;
  collected?: CollectedFilter | null;
  enabled?: boolean;
};

/**
 * Name search over GET /pois per §13.1.
 * Trims and debounces the query 250 ms and stays disabled for an empty
 * query so clearing the box never fires a global list request.
 */
export function usePoiSearch({
  search,
  category,
  collected,
  enabled = true,
}: UsePoiSearchParams) {
  const debouncedSearch = useDebouncedValue(search.trim(), 250);

  return useQuery({
    queryKey: ["pois", "search", debouncedSearch, category ?? "all", collected ?? "all"],
    queryFn: () =>
      fetchPois({ search: debouncedSearch, category, collected: collected ?? undefined, limit: 100 }),
    enabled: enabled && debouncedSearch.length > 0,
    placeholderData: keepPreviousData,
    staleTime: 60 * 1000,
    retry: 1,
  });
}
