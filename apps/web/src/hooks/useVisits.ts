import { useQuery } from "@tanstack/react-query";
import { fetchMyVisits, isAuthenticated } from "../lib/api";

export function useVisits() {
  const authed = isAuthenticated();
  return useQuery({
    queryKey: ["visits", "me"],
    queryFn: fetchMyVisits,
    enabled: authed,
    staleTime: 60 * 1000,
    retry: false,
  });
}
