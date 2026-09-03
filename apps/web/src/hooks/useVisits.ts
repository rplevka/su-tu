import { useQuery, useQueryClient } from "@tanstack/react-query";
import { fetchMyVisits, isAuthenticated } from "../lib/api";

export const visitsMeKey = ["visits", "me"] as const;

export function useVisits() {
  const authed = isAuthenticated();
  return useQuery({
    queryKey: visitsMeKey,
    queryFn: fetchMyVisits,
    enabled: authed,
    staleTime: 60 * 1000,
    retry: false,
  });
}

export function useInvalidateVisits() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: visitsMeKey });
}
