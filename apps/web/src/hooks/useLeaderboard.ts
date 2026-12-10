import { useQuery } from "@tanstack/react-query";
import { fetchLeaderboard, type FetchLeaderboardParams } from "../lib/api";

/** Leaderboard query - one cached request per period plus category plus page. */
export function useLeaderboard(params: FetchLeaderboardParams = {}) {
  const period = params.period ?? "all";
  const category = params.category ?? null;
  const limit = params.limit ?? 50;
  const offset = params.offset ?? 0;
  return useQuery({
    queryKey: ["leaderboard", period, category, limit, offset],
    queryFn: () => fetchLeaderboard({ period, category, limit, offset }),
    staleTime: 30 * 1000,
    retry: false,
  });
}
