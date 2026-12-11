import type { AuthConfig } from "./api";

/**
 * Resolved registration gate for the UI.
 *
 * "loading" and "error" mean the mode is not known yet. Neither is allowed to
 * render a register form: guessing "open" would show a working-looking form
 * that only fails at POST when the API is invite-only. Data always wins, so a
 * stale value stays usable while a refetch is in flight or failing.
 */
export type RegistrationGate = "loading" | "error" | "invite" | "open";

export type AuthConfigQueryState = {
  isLoading?: boolean;
  isError?: boolean;
  data?: AuthConfig | null;
};

export function registrationGate(query: AuthConfigQueryState): RegistrationGate {
  if (query.data) {
    return query.data.registration_mode === "invite" ? "invite" : "open";
  }
  if (query.isError) return "error";
  return "loading";
}
