/**
 * Mobile API client per 13.1 + 10 + 13.3 + 9.2 + 11 + 13.2 + 9.3.
 * Read paths: fetchPois, fetchCategories, fetchMyVisits.
 * Write path: postVisit for collect flow with SecureStore bearer.
 * Undo path: deleteVisit sends DELETE /visits/{id} with SecureStore bearer.
 * Auth uses expo-secure-store bearer token with silent refresh - any 401
 * (except /auth/*) tries one POST /auth/refresh with the stored refresh
 * token, persists the new access plus refresh pair, then retries once.
 * Refresh failure clears both tokens and throws unauthorized with no retry.
 * Profile: GET /me via fetchMe (fetchProfile alias), PATCH /me with
 * display_name via patchMe (updateProfile alias), GET /me/export via
 * fetchExport (exportProfile alias), DELETE /me via deleteMe
 * (deleteProfile alias). All use SecureStore bearer via apiFetch and throw
 * inline errors with the first 300 chars of the body. DELETE success lets
 * logout clear the cached profile for local logout.
 * Gamification: GET /leaderboard via fetchLeaderboard, GET /leaderboard/me via
 * fetchMyLeaderboard, GET /points/me via fetchMyPoints. Visit success plus
 * VisitApiError carry the points and revisit cooldown fields.
 */

import * as SecureStore from "expo-secure-store";
import { isValidBbox, type TransportMode } from "@su-tu/shared";

export type Category = {
  id: number;
  slug: string;
  name: string;
  name_en?: string | null;
  icon: string;
  color: string;
  sort_order: number;
  config: Record<string, unknown>;
  is_enabled: boolean;
};

export type PoiProperties = {
  id: number;
  slug: string | null;
  name: string;
  alt_names?: string[] | null;
  description?: string | null;
  category_id: number;
  category_slug: string;
  source: string;
  confidence: "high" | "medium" | "low";
  status: string;
  metadata: Record<string, unknown>;
  accuracy_m?: number | null;
  distance_m?: number | null;
  points_value?: number | null;
};

export type PoiFeature = {
  type: "Feature";
  geometry: { type: "Point"; coordinates: [number, number] };
  properties: PoiProperties;
  id?: number;
};

export type PoiFeatureCollection = {
  type: "FeatureCollection";
  features: PoiFeature[];
  total: number;
  limit: number;
  offset: number;
};

export type MyVisit = {
  id: number;
  poi_id: number;
  visited_at?: string;
  distance_m?: number;
  client_uuid?: string;
};

export type StatsByCategory = {
  category_id: number;
  slug: string;
  name: string;
  name_en?: string | null;
  icon: string;
  color: string;
  total: number;
  total_in_category: number;
  collected: number;
  completion_pct: number;
};

export type StatsResponse = {
  total: number;
  total_collected: number;
  collected: number;
  total_pois: number;
  total_published: number;
  completion_pct: number;
  completion: number;
  by_category: StatsByCategory[];
};

/** GET /me/stats - profile stats per S13.1. Uses SecureStore bearer via apiFetch. */
export async function fetchStats(): Promise<StatsResponse> {
  const res = await apiFetch("/me/stats");
  if (res.status === 401) {
    throw new Error("unauthorized");
  }
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`GET /me/stats failed ${res.status} ${t.slice(0, 200)}`);
  }
  return (await res.json()) as StatsResponse;
}

export type LeaderboardPeriod = "all" | "year" | "month";

export type LeaderboardItem = {
  rank: number | null;
  user_id: number;
  display_name: string;
  points: number;
  poi_count: number;
  first_finds: number;
};

export type LeaderboardResponse = {
  items: LeaderboardItem[];
  total: number;
  limit: number;
  offset: number;
  period: LeaderboardPeriod;
  category?: string | null;
};

export type FetchLeaderboardParams = {
  period?: LeaderboardPeriod;
  category?: string | null;
  limit?: number;
  offset?: number;
};

function leaderboardQuery(params: FetchLeaderboardParams): string {
  const q = new URLSearchParams();
  q.set("period", params.period ?? "all");
  if (params.category) q.set("category", params.category);
  if (params.limit != null) q.set("limit", String(params.limit));
  if (params.offset != null) q.set("offset", String(params.offset));
  return q.toString();
}

/** GET /leaderboard - public ranked board per S13.1. */
export async function fetchLeaderboard(
  params: FetchLeaderboardParams = {},
): Promise<LeaderboardResponse> {
  const res = await apiFetch(`/leaderboard?${leaderboardQuery(params)}`);
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`GET /leaderboard failed ${res.status}: ${t.slice(0, 300)}`);
  }
  return (await res.json()) as LeaderboardResponse;
}

/** GET /leaderboard/me - current user's row, rank null when unranked. */
export async function fetchMyLeaderboard(
  params: Pick<FetchLeaderboardParams, "period" | "category"> = {},
): Promise<LeaderboardItem> {
  const q = new URLSearchParams();
  q.set("period", params.period ?? "all");
  if (params.category) q.set("category", params.category);
  const res = await apiFetch(`/leaderboard/me?${q.toString()}`);
  if (res.status === 401) {
    throw new Error("unauthorized");
  }
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`GET /leaderboard/me failed ${res.status}: ${t.slice(0, 300)}`);
  }
  return (await res.json()) as LeaderboardItem;
}

export type PointEvent = {
  id: number;
  kind: string;
  points: number;
  poi_id: number | null;
  poi_name: string | null;
  visit_id: number | null;
  reverses_event_id: number | null;
  created_at: string;
  metadata: Record<string, unknown>;
};

export type PointsHistoryResponse = {
  items: PointEvent[];
  total: number;
  limit: number;
  offset: number;
};

/** GET /points/me - the caller's append-only points ledger. */
export async function fetchMyPoints(
  limit = 50,
  offset = 0,
): Promise<PointsHistoryResponse> {
  const q = new URLSearchParams();
  q.set("limit", String(limit));
  q.set("offset", String(offset));
  const res = await apiFetch(`/points/me?${q.toString()}`);
  if (res.status === 401) {
    throw new Error("unauthorized");
  }
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`GET /points/me failed ${res.status}: ${t.slice(0, 300)}`);
  }
  return (await res.json()) as PointsHistoryResponse;
}

export type AchievementsMeResponse = {
  earned: EarnedAchievement[];
  rivers: RiverAchievement[];
  activities: ActivityAchievement[];
  summary: AchievementsSummary;
};

export type ActivityAchievement = {
  key: string;
  group_key: string;
  name: string;
  name_en: string;
  description?: string | null;
  description_en?: string | null;
  image_url: string;
  metric: string;
  value: number;
  target: number;
  earned: boolean;
  earned_pct: number;
  earned_at?: string | null;
};

export type RiverAchievement = {
  key: string;
  name: string;
  name_en: string;
  landmark: string;
  landmark_en: string;
  image_url: string;
  collected: number;
  total: number;
  earned: boolean;
  earned_pct: number;
  earned_at?: string | null;
};

export type EarnedAchievement = {
  key: string;
  kind:
    | "river_completion"
    | "top_collector"
    | "region_top"
    | "poi_podium"
    | "activity";
  name: string;
  name_en: string;
  image_url: string;
  earned_at?: string | null;
  tier?: number | null;
  poi_id?: number | null;
  poi_name?: string | null;
  region?: string | null;
  points?: number | null;
  collected?: number | null;
  total?: number | null;
};

export type AchievementsSummary = {
  total_earned: number;
  river_badges: number;
  rivers_completed: number;
  rivers_total: number;
  podium_badges: number;
  top_collector: boolean;
  region_top: string[];
};

/** GET /achievements/me - earned badges plus river and activity progress for the profile. */
export async function fetchMyAchievements(): Promise<AchievementsMeResponse> {
  const res = await apiFetch("/achievements/me");
  if (res.status === 401) {
    throw new Error("unauthorized");
  }
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`GET /achievements/me failed ${res.status}: ${t.slice(0, 300)}`);
  }
  return (await res.json()) as AchievementsMeResponse;
}

/** Resolve a static badge path against the API host root. */
export function assetUrl(path: string): string {
  const base = getApiBase();
  const root = base.endsWith("/api/v1") ? base.slice(0, -7) : base;
  return `${root}${path.startsWith("/") ? path : `/${path}`}`;
}

export type UserPreferences = {
  show_tips_on_startup?: boolean;
};

export type UserPreferencesPatch = Partial<UserPreferences>;

export { DEFAULT_USER_PREFERENCES, showTipsOnStartup } from "./preferences";

export type MeResponse = {
  id: number;
  email: string;
  display_name: string;
  role: string;
  created_at: string | null;
  is_active: boolean;
  avatar_updated_at?: string | null;
  preferences?: UserPreferences;
};

export type ProfileResponse = MeResponse;

/** GET /me - current profile per S13.1. Uses SecureStore bearer via apiFetch. */
export async function fetchMe(): Promise<MeResponse> {
  const res = await apiFetch("/me");
  if (res.status === 401) {
    throw new Error("unauthorized");
  }
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`GET /me failed ${res.status} ${t.slice(0, 300)}`);
  }
  return (await res.json()) as MeResponse;
}

/** GET /me alias kept for readability - same as fetchMe. */
export async function fetchProfile(): Promise<ProfileResponse> {
  const res = await apiFetch("/me");
  if (res.status === 401) {
    throw new Error("unauthorized");
  }
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`GET /me failed ${res.status} ${t.slice(0, 300)}`);
  }
  return (await res.json()) as ProfileResponse;
}

/**
 * PATCH /me - update display name per S13.1.
 * Sends display_name with SecureStore bearer via apiFetch.
 */
export async function patchMe(display_name: string): Promise<MeResponse> {
  const res = await apiFetch("/me", {
    method: "PATCH",
    body: JSON.stringify({ display_name }),
  });
  if (res.status === 401) {
    throw new Error("unauthorized");
  }
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`PATCH /me failed ${res.status} ${t.slice(0, 300)}`);
  }
  return (await res.json()) as MeResponse;
}

/** PATCH /me alias - update display name with SecureStore bearer via apiFetch. */
export async function updateProfile(display_name: string): Promise<ProfileResponse> {
  const res = await apiFetch("/me", {
    method: "PATCH",
    body: JSON.stringify({ display_name }),
  });
  if (res.status === 401) {
    throw new Error("unauthorized");
  }
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`PATCH /me failed ${res.status} ${t.slice(0, 300)}`);
  }
  return (await res.json()) as ProfileResponse;
}

/** PATCH /me/preferences - merge validated account preference keys. */
export async function patchPreferences(
  preferences: UserPreferencesPatch,
): Promise<MeResponse> {
  const res = await apiFetch("/me/preferences", {
    method: "PATCH",
    body: JSON.stringify(preferences),
  });
  if (res.status === 401) {
    throw new Error("unauthorized");
  }
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`PATCH /me/preferences failed ${res.status} ${t.slice(0, 300)}`);
  }
  return (await res.json()) as MeResponse;
}

/** PUT /me/avatar - upload a base64 image, max 512 KB server-side. */
export async function uploadAvatar(
  image_base64: string,
  mime: string,
): Promise<{ avatar_updated_at: string | null }> {
  const res = await apiFetch("/me/avatar", {
    method: "PUT",
    body: JSON.stringify({ image_base64, mime }),
  });
  if (res.status === 401) {
    throw new Error("unauthorized");
  }
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`PUT /me/avatar failed ${res.status} ${t.slice(0, 300)}`);
  }
  return (await res.json()) as { avatar_updated_at: string | null };
}

/** DELETE /me/avatar - remove the current profile picture. */
export async function deleteAvatar(): Promise<void> {
  const res = await apiFetch("/me/avatar", { method: "DELETE" });
  if (res.status === 401) {
    throw new Error("unauthorized");
  }
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`DELETE /me/avatar failed ${res.status} ${t.slice(0, 300)}`);
  }
}

/** Public avatar URL with a cache-busting timestamp. */
export function avatarUrl(
  profile: Pick<MeResponse, "id" | "avatar_updated_at"> | null | undefined,
): string | null {
  if (!profile?.avatar_updated_at) return null;
  const version = encodeURIComponent(profile.avatar_updated_at);
  return `${getApiBase()}/users/${profile.id}/avatar?v=${version}`;
}

/** GET /me/export - GDPR export per S12 S13.1. Uses SecureStore bearer via apiFetch. */
export async function fetchExport(): Promise<Record<string, unknown>> {
  const res = await apiFetch("/me/export");
  if (res.status === 401) {
    throw new Error("unauthorized");
  }
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`GET /me/export failed ${res.status} ${t.slice(0, 300)}`);
  }
  return (await res.json()) as Record<string, unknown>;
}

/** GET /me/export alias with SecureStore bearer via apiFetch. */
export async function exportProfile(): Promise<Record<string, unknown>> {
  const res = await apiFetch("/me/export");
  if (res.status === 401) {
    throw new Error("unauthorized");
  }
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`GET /me/export failed ${res.status} ${t.slice(0, 300)}`);
  }
  return (await res.json()) as Record<string, unknown>;
}

/**
 * DELETE /me - GDPR hard delete per S12 S13.1.
 * Uses SecureStore bearer via apiFetch. On success the caller clears the
 * cached profile with logout() so the app returns to logged-out state.
 */
export async function deleteMe(): Promise<{ detail: string; user_id: number }> {
  const res = await apiFetch("/me", { method: "DELETE" });
  if (res.status === 401) {
    throw new Error("unauthorized");
  }
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`DELETE /me failed ${res.status} ${t.slice(0, 300)}`);
  }
  return (await res.json()) as { detail: string; user_id: number };
}

/** DELETE /me alias with SecureStore bearer via apiFetch. */
export async function deleteProfile(): Promise<{ detail: string; user_id: number }> {
  const res = await apiFetch("/me", { method: "DELETE" });
  if (res.status === 401) {
    throw new Error("unauthorized");
  }
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`DELETE /me failed ${res.status} ${t.slice(0, 300)}`);
  }
  return (await res.json()) as { detail: string; user_id: number };
}

export function getApiBase(): string {
  const envUrl =
    typeof process !== "undefined" ? process.env.EXPO_PUBLIC_API_URL : undefined;
  if (envUrl && envUrl.length > 0) {
    return envUrl.replace(/\/$/, "");
  }
  // Expo Go and release builds default to the live API. Local dev overrides
  // this with EXPO_PUBLIC_API_URL=http://localhost:8000/api/v1.
  return "https://su-tu.lan.plevka.cz/api/v1";
}

export async function getAccessToken(): Promise<string | null> {
  try {
    const token = await SecureStore.getItemAsync("access_token");
    return token ?? null;
  } catch {
    return null;
  }
}

async function authHeader(): Promise<Record<string, string>> {
  const token = await getAccessToken();
  if (token) return { Authorization: `Bearer ${token}` };
  return {};
}

async function apiFetch(path: string, init?: RequestInit): Promise<Response> {
  const base = getApiBase();
  const url = `${base}${path}`;
  const auth = await authHeader();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...auth,
    ...((init?.headers as Record<string, string>) ?? {}),
  };
  const res = await fetch(url, { ...init, headers });
  if (res.status !== 401) {
    return res;
  }
  // Never refresh for auth endpoints - preserves login plus register
  // error shapes and avoids loops on /auth/refresh itself.
  if (path.startsWith("/auth/")) {
    return res;
  }
  let refresh: string | null = null;
  try {
    refresh = await SecureStore.getItemAsync("refresh_token");
  } catch {
    return res;
  }
  if (!refresh) {
    return res;
  }
  // Silent refresh: one POST /auth/refresh with the stored refresh token.
  let refreshRes: Response;
  try {
    refreshRes = await fetch(`${base}/auth/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refresh, refresh_token: refresh }),
    });
  } catch {
    return res;
  }
  if (!refreshRes.ok) {
    try {
      await SecureStore.deleteItemAsync("access_token");
    } catch {
      // ignore clear failure
    }
    try {
      await SecureStore.deleteItemAsync("refresh_token");
    } catch {
      // ignore clear failure
    }
    throw new Error("unauthorized");
  }
  let newAccess: string | undefined;
  let newRefresh: string | undefined;
  try {
    const data = (await refreshRes.json()) as Record<string, unknown>;
    newAccess = (data["access_token"] ?? data["access"]) as string | undefined;
    newRefresh = (data["refresh_token"] ?? data["refresh"]) as string | undefined;
  } catch {
    try {
      await SecureStore.deleteItemAsync("access_token");
    } catch {
      // ignore clear failure
    }
    try {
      await SecureStore.deleteItemAsync("refresh_token");
    } catch {
      // ignore clear failure
    }
    throw new Error("unauthorized");
  }
  if (!newAccess || !newRefresh) {
    try {
      await SecureStore.deleteItemAsync("access_token");
    } catch {
      // ignore clear failure
    }
    try {
      await SecureStore.deleteItemAsync("refresh_token");
    } catch {
      // ignore clear failure
    }
    throw new Error("unauthorized");
  }
  try {
    await SecureStore.setItemAsync("access_token", newAccess);
  } catch {
    // ignore persist failure - still retry with in-memory token
  }
  try {
    await SecureStore.setItemAsync("refresh_token", newRefresh);
  } catch {
    // ignore persist failure - still retry with in-memory token
  }
  // Retry the original request once with the new access token.
  const retryHeaders: Record<string, string> = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${newAccess}`,
    ...((init?.headers as Record<string, string>) ?? {}),
  };
  if (
    auth["Authorization"] &&
    retryHeaders["Authorization"] === auth["Authorization"]
  ) {
    retryHeaders["Authorization"] = `Bearer ${newAccess}`;
  }
  const retryRes = await fetch(url, { ...init, headers: retryHeaders });
  return retryRes;
}

export type RegistrationMode = "open" | "invite";

export type AuthConfig = {
  registration_mode: RegistrationMode;
};

/** GET /auth/config - public switch between open and invite-only registration. */
export async function fetchAuthConfig(): Promise<AuthConfig> {
  const res = await apiFetch("/auth/config");
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`GET /auth/config failed ${res.status}: ${t.slice(0, 300)}`);
  }
  return (await res.json()) as AuthConfig;
}

export type RegisterResponse = {
  id: number;
  email: string;
  display_name: string;
  role: string;
  created_at: string | null;
};

/**
 * Register a new account per S12 + S13.1.
 * POSTs email plus password plus display name to /auth/register (201 on
 * success), then auto-logins with the same credentials via POST /auth/login
 * so the SecureStore access plus refresh pair is stored. Duplicate-email
 * (409 EMAIL_TAKEN) and validation failures (422 VALIDATION_ERROR) throw as
 * inline form errors without navigation - the caller surfaces e.message
 * inline in the register form.
 *
 * In invite mode the pasted code travels as invite_token; a missing or
 * unusable token answers 403 INVITE_REQUIRED or 410 INVITATION_USED and the
 * form stays on screen. Open mode omits the field entirely.
 */
export async function register(
  email: string,
  password: string,
  displayName: string,
  inviteToken?: string,
): Promise<RegisterResponse> {
  const body: Record<string, unknown> = {
    email,
    password,
    display_name: displayName,
  };
  const token = inviteToken?.trim();
  if (token) body["invite_token"] = token;
  const res = await apiFetch("/auth/register", {
    method: "POST",
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`Register failed ${res.status} ${t.slice(0, 300)}`);
  }
  const data = (await res.json()) as RegisterResponse;
  // On 201 auto-login with the same credentials to store SecureStore pair.
  await login(email, password);
  return data;
}

/** POST /auth/login - email login per S12. Stores token pair in SecureStore. */
export async function login(email: string, password: string): Promise<void> {
  const res = await apiFetch("/auth/login", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`POST /auth/login failed ${res.status} ${t.slice(0, 300)}`);
  }
  const data = (await res.json()) as Record<string, unknown>;
  const access = (data["access_token"] ?? data["access"]) as string | undefined;
  const refresh = (data["refresh_token"] ?? data["refresh"]) as string | undefined;
  if (!access || !refresh) {
    throw new Error("POST /auth/login failed: missing tokens in response");
  }
  await SecureStore.setItemAsync("access_token", access);
  await SecureStore.setItemAsync("refresh_token", refresh);
}

/** POST /auth/logout - revokes refresh token then clears SecureStore pair. */
export async function logout(): Promise<void> {
  let refresh: string | null = null;
  try {
    refresh = await SecureStore.getItemAsync("refresh_token");
  } catch {
    refresh = null;
  }
  try {
    if (refresh) {
      await apiFetch("/auth/logout", {
        method: "POST",
        body: JSON.stringify({ refresh, refresh_token: refresh }),
      });
    }
  } catch {
    // ignore request failure - still clear local tokens below
  } finally {
    try {
      await SecureStore.deleteItemAsync("access_token");
    } catch {
      // ignore clear failure
    }
    try {
      await SecureStore.deleteItemAsync("refresh_token");
    } catch {
      // ignore clear failure
    }
  }
}

export async function fetchCategories(): Promise<Category[]> {
  const res = await apiFetch("/categories");
  if (!res.ok) {
    throw new Error(`GET /categories failed: ${res.status}`);
  }
  const data = (await res.json()) as Category[];
  return data;
}

export type FetchPoisParams = {
  bbox?: string | null;
  category?: string | null;
  status?: string;
  search?: string | null;
  limit?: number;
  offset?: number;
};

export async function fetchPois(params: FetchPoisParams): Promise<PoiFeatureCollection> {
  const q = new URLSearchParams();
  if (params.bbox) q.set("bbox", params.bbox);
  if (params.category) q.set("category", params.category);
  if (params.status) q.set("status", params.status);
  else q.set("status", "published");
  if (params.search) q.set("search", params.search);
  if (params.limit != null) q.set("limit", String(params.limit));
  if (params.offset != null) q.set("offset", String(params.offset));
  const suffix = q.toString() ? `?${q.toString()}` : "";
  const res = await apiFetch(`/pois${suffix}`);
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`GET /pois failed ${res.status}: ${text.slice(0, 200)}`);
  }
  const data = (await res.json()) as PoiFeatureCollection;
  return data;
}

/**
 * Load the full published dataset through the existing paged POI endpoint
 * per 10 + 13.3.
 *
 * Follows limit/offset/total until all published POIs are in memory:
 * - pages with `limit=pageSize` and increasing `offset`
 * - merges pages without duplicates by POI id (last wins, stable sort by id)
 * - tolerates `total` growing between pages by re-reading latest `total`
 *   each iteration and continuing until unique count >= latest total or an
 *   empty page arrives (plus a maxPages guard against runaway growth).
 *
 * Keeps bbox/category/search/status params identical on every page so the
 * caller can keep the current viewport bbox request when usable and fall
 * back to global loading otherwise (see App effectiveBbox).
 */
export type FetchAllPoisParams = FetchPoisParams & {
  pageSize?: number;
  maxPages?: number;
};

/** Merge page feature lists without duplicates by POI id (last wins). */
export function mergePoiFeaturesDeduped(...pages: PoiFeature[][]): PoiFeature[] {
  const byId = new Map<number, PoiFeature>();
  for (const page of pages) {
    for (const f of page) {
      const id = (f as PoiFeature | undefined)?.properties?.id;
      if (typeof id === "number" && !Number.isNaN(id)) {
        byId.set(id, f);
      }
    }
  }
  return Array.from(byId.values()).sort((a, b) => a.properties.id - b.properties.id);
}

export type RiverSpring = {
  river: string;
  spring: PoiFeature;
};

export async function fetchRiverSprings(poiId: number): Promise<RiverSpring[]> {
  const res = await apiFetch(`/pois/${poiId}/river-springs`);
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`GET /pois/${poiId}/river-springs failed ${res.status}: ${text.slice(0, 200)}`);
  }
  const data = (await res.json()) as { items?: RiverSpring[] };
  return data.items ?? [];
}

export async function fetchPoiById(id: number): Promise<PoiFeature> {
  const res = await apiFetch(`/pois/${id}`);
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`GET /pois/${id} failed ${res.status}: ${text.slice(0, 200)}`);
  }
  return (await res.json()) as PoiFeature;
}

export async function fetchAllPois(
  params: FetchPoisParams & {
    pageSize?: number;
    maxPages?: number;
    onPage?: (features: PoiFeature[], total: number) => void;
    shouldStop?: () => boolean;
  },
): Promise<PoiFeatureCollection> {
  const rawSize = params.pageSize ?? params.limit ?? 100;
  const pageSize = Math.min(Math.max(Math.floor(rawSize), 1), 100);
  const startOffset = params.offset ?? 0;
  const maxPages = params.maxPages ?? 500;

  const base: FetchPoisParams = {
    bbox: params.bbox ?? undefined,
    category: params.category ?? undefined,
    status: params.status ?? "published",
    search: params.search ?? undefined,
  };

  const merged = new Map<number, PoiFeature>();
  let total = Number.POSITIVE_INFINITY;
  let offset = startOffset;
  let pagesFetched = 0;

  while (merged.size < total && pagesFetched < maxPages) {
    if (params.shouldStop?.()) break;
    const page = await fetchPois({ ...base, limit: pageSize, offset });
    const pageTotal =
      typeof page.total === "number" && Number.isFinite(page.total) ? page.total : merged.size;
    total = pageTotal;
    const features = Array.isArray(page.features) ? page.features : [];
    for (const f of features) {
      const id = (f as PoiFeature | undefined)?.properties?.id;
      if (typeof id === "number" && !Number.isNaN(id)) {
        merged.set(id, f);
      }
    }
    pagesFetched += 1;
    if (params.onPage) {
      const snapshot = Array.from(merged.values()).sort(
        (a, b) => a.properties.id - b.properties.id,
      );
      params.onPage(
        snapshot,
        Number.isFinite(total) ? Math.max(total, snapshot.length) : snapshot.length,
      );
    }
    if (params.shouldStop?.()) break;
    if (features.length === 0) break;
    if (merged.size >= total) break;
    // Advance server offset by returned count so a short last page does not
    // skip rows when total grew between pages.
    offset += features.length;
  }

  const features = Array.from(merged.values()).sort(
    (a, b) => a.properties.id - b.properties.id,
  );
  const finalTotal = Number.isFinite(total) ? Math.max(total, features.length) : features.length;
  return {
    type: "FeatureCollection",
    features,
    total: finalTotal,
    limit: pageSize,
    offset: startOffset,
  };
}

export async function fetchMyVisits(): Promise<MyVisit[]> {
  const res = await apiFetch("/visits/me");
  if (res.status === 401) {
    throw new Error("unauthorized");
  }
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`GET /visits/me failed ${res.status} ${t.slice(0, 200)}`);
  }
  const data = await res.json();
  if (Array.isArray(data)) return data as MyVisit[];
  if (data && Array.isArray((data as { visits?: unknown }).visits)) {
    return (data as { visits: MyVisit[] }).visits;
  }
  return [];
}

/**
 * DELETE /visits/{id} - undo own recent visit per S13.1.
 * Sends DELETE with the stored bearer token via apiFetch. On 200 returns
 * the deleted id (id or deleted_id from the body). On failure throws an
 * Error containing the status plus the first 300 chars of the body snippet
 * so callers can show row-level errors for 403 forbidden plus 404 not-found
 * plus 410 expired without clearing the list.
 */
/** GET /pois/{id}/visits - visit book, gated by auth on the server. */
export async function fetchPoiVisitBook(poiId: number): Promise<PoiVisitBook> {
  const res = await apiFetch(`/pois/${poiId}/visits`);
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`GET /pois/${poiId}/visits failed ${res.status}: ${t.slice(0, 300)}`);
  }
  return (await res.json()) as PoiVisitBook;
}

/** PUT /visits/{id}/review - owner sets 1 to 5 stars, optional comment and transport. */
export async function saveVisitReview(
  visitId: number,
  input: { rating: number; comment?: string | null; transport?: TransportMode | null },
): Promise<VisitReview> {
  const body: {
    rating: number;
    comment?: string | null;
    transport?: TransportMode;
  } = { rating: input.rating };
  if (input.comment != null && input.comment.trim() !== "") {
    body.comment = input.comment.trim();
  }
  if (input.transport) {
    body.transport = input.transport;
  }
  const res = await apiFetch(`/visits/${visitId}/review`, {
    method: "PUT",
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`PUT /visits/${visitId}/review failed ${res.status}: ${t.slice(0, 300)}`);
  }
  return (await res.json()) as VisitReview;
}

/** POST /visits/{id}/photos - owner uploads one base64 JPEG/PNG/WebP image. */
export async function uploadVisitPhoto(
  visitId: number,
  imageBase64: string,
): Promise<VisitPhoto> {
  const res = await apiFetch(`/visits/${visitId}/photos`, {
    method: "POST",
    body: JSON.stringify({ image_base64: imageBase64 }),
  });
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`POST /visits/${visitId}/photos failed ${res.status}: ${t.slice(0, 300)}`);
  }
  return (await res.json()) as VisitPhoto;
}

/** Absolute URL for a stored visit photo. */
export function visitPhotoUrl(photoId: string): string {
  return `${getApiBase()}/visit-photos/${encodeURIComponent(photoId)}`;
}

export async function deleteVisit(visitId: number): Promise<number> {
  const res = await apiFetch(`/visits/${visitId}`, { method: "DELETE" });
  if (res.status === 401) {
    throw new Error("unauthorized");
  }
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`DELETE /visits/${visitId} failed ${res.status} ${t.slice(0, 300)}`);
  }
  try {
    const data = (await res.json()) as Record<string, unknown>;
    const id = (data["id"] ?? data["deleted_id"]) as unknown;
    if (typeof id === "number" && !Number.isNaN(id)) return id;
  } catch {
    // empty or non-JSON 200 still means deleted - fall through to visitId
  }
  return visitId;
}

/** Check if bbox string is usable within 2deg limit per 13.3. */
export function isBboxUsable(bbox: string | null | undefined): boolean {
  if (!bbox) return false;
  if (!isValidBbox(bbox)) return false;
  const parts = bbox.split(",").map(Number);
  const [minLon, minLat, maxLon, maxLat] = parts;
  const width = maxLon - minLon;
  const height = maxLat - minLat;
  if (width > 2 || height > 2) return false;
  return true;
}

export type PostVisitInput = {
  poi_id: number;
  lat: number;
  lon: number;
  accuracy: number;
  timestamp: string;
  client_uuid: string;
  is_mock?: boolean;
  speed_mps?: number | null;
  offline?: boolean;
};

export type PointsBreakdown = {
  base_points: number;
  difficulty: number;
  base_value: number;
  base_awarded: number;
  discovery_bonus: number;
  revisit_awarded: number;
};

export type VisitSuccess = {
  id: number;
  poi_id: number;
  was_already_collected: boolean;
  distance_m: number | null;
  visited_at: string | null;
  visit_rank?: number | null;
  points_awarded?: number;
  points_breakdown?: PointsBreakdown | null;
  total_points?: number;
  next_revisit_at?: string | null;
  revisit_capped?: boolean;
};

export type VisitPhoto = {
  id: string;
  width: number;
  height: number;
};

export type PoiVisitEntry = {
  visit_id: number;
  user_id: number;
  display_name: string;
  avatar_updated_at: string | null;
  visited_at: string | null;
  rating: number | null;
  comment: string | null;
  transport: TransportMode | null;
  photos: VisitPhoto[];
  is_mine: boolean;
};

export type PoiVisitBook = {
  visit_count: number;
  last_visit_at: string | null;
  rating_count?: number;
  average_rating?: number | null;
  entries?: PoiVisitEntry[];
};

export type VisitReview = {
  visit_id: number;
  poi_id: number;
  rating: number;
  comment: string | null;
  transport: TransportMode | null;
  reviewed_at: string;
};

export type ProblemJson = {
  code: string;
  type: string;
  title: string;
  detail: string;
  request_id?: string | null;
  next_revisit_at?: string | null;
};

export class VisitApiError extends Error {
  status: number;
  code: string;
  type: string;
  title: string;
  detail: string;
  request_id: string | null;
  retryAfter: number | null;
  next_revisit_at: string | null;

  constructor(
    status: number,
    problem: ProblemJson,
    opts?: { retryAfter?: number | null },
  ) {
    super(problem.detail || problem.title || `POST /visits failed ${status}`);
    this.name = "VisitApiError";
    this.status = status;
    this.code = problem.code;
    this.type = problem.type;
    this.title = problem.title;
    this.detail = problem.detail;
    this.request_id = problem.request_id ?? null;
    this.retryAfter = opts?.retryAfter ?? null;
    this.next_revisit_at = problem.next_revisit_at ?? null;
  }
}

function newRequestId(): string {
  try {
    const g = globalThis as unknown as { crypto?: { randomUUID?: () => string } };
    const c = g.crypto;
    if (c && typeof c.randomUUID === "function") return c.randomUUID();
  } catch {
    // fall through to fallback
  }
  return `req-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function newClientUuid(): string {
  try {
    const g = globalThis as unknown as { crypto?: { randomUUID?: () => string } };
    const c = g.crypto;
    if (c && typeof c.randomUUID === "function") return c.randomUUID();
  } catch {
    // fall through to fallback
  }
  return `uuid-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** POST /visits - server-validated collect per S11 + S13.1 + S13.2 + S9.3 + S8.4. */
export async function postVisit(input: PostVisitInput): Promise<VisitSuccess> {
  const requestId = newRequestId();
  const res = await apiFetch("/visits", {
    method: "POST",
    body: JSON.stringify(input),
    headers: { "X-Request-ID": requestId },
  });
  if (res.ok) {
    return (await res.json()) as VisitSuccess;
  }
  let retryAfter: number | null = null;
  if (res.status === 429) {
    const raw = res.headers.get("Retry-After") ?? res.headers.get("retry-after");
    if (raw != null) {
      const n = Number.parseInt(raw, 10);
      if (Number.isFinite(n) && n >= 0) retryAfter = n;
    }
  }
  let problem: ProblemJson;
  try {
    const body = (await res.json()) as Partial<ProblemJson> & { detail?: unknown };
    problem = {
      code: typeof body.code === "string" ? body.code : "HTTP_ERROR",
      type: typeof body.type === "string" ? body.type : "https://su-tu.cz/errors/http_error",
      title: typeof body.title === "string" ? body.title : `Request failed ${res.status}`,
      detail:
        typeof body.detail === "string"
          ? body.detail
          : `POST /visits failed ${res.status}`,
      request_id:
        typeof body.request_id === "string"
          ? body.request_id
          : res.headers.get("X-Request-ID"),
      next_revisit_at:
        typeof body.next_revisit_at === "string" ? body.next_revisit_at : null,
    };
  } catch {
    const text = await res.text().catch(() => "");
    problem = {
      code: "HTTP_ERROR",
      type: "https://su-tu.cz/errors/http_error",
      title: `Request failed ${res.status}`,
      detail: text.slice(0, 300) || `POST /visits failed ${res.status}`,
      request_id: res.headers.get("X-Request-ID"),
    };
  }
  throw new VisitApiError(res.status, problem, { retryAfter });
}
