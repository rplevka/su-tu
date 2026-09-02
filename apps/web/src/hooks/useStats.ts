import { useQuery } from "@tanstack/react-query";
import { fetchStats, isAuthenticated } from "../lib/api";

export function useStats() {
  const authed = isAuthenticated();
  return useQuery({
    queryKey: ["me", "stats"],
    queryFn: fetchStats,
    enabled: authed,
    staleTime: 30 * 1000,
    retry: false,
  });
}
