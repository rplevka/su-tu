import { useQuery } from "@tanstack/react-query";
import { fetchAuthConfig, type AuthConfig } from "../lib/api";

/**
 * Public auth config per §12 - tells the profile page whether registration
 * is open or invite-only. Cached for the session because it only changes on
 * a server env change. A failed request surfaces as an error; callers must
 * not fall back to the open default. See registrationGate in
 * ../lib/registrationMode.
 */
export function useAuthConfig() {
  return useQuery<AuthConfig>({
    queryKey: ["auth", "config"],
    queryFn: fetchAuthConfig,
    staleTime: 5 * 60 * 1000,
    retry: 1,
    refetchOnWindowFocus: false,
  });
}
