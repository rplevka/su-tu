/**
 * Typed API client per §13.1 + §10 + §18 shared contracts.
 * Uses packages/shared Zod schemas but validates leniently client-side.
 */

import { ApiError, type ApiProblem } from "./errors";
import type { TransportMode } from "@su-tu/shared";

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

function getApiBase(): string {
  // VITE_API_URL is set to http://localhost:8000/api/v1 in dev compose
  // In prod/nginx it should fallback to /api/v1 (proxied)
  // import.meta.env typing is string | undefined
  const envUrl = (import.meta as unknown as { env: Record<string, string | undefined> }).env
    ?.VITE_API_URL as string | undefined;
  if (envUrl && envUrl.length > 0) {
    return envUrl.replace(/\/$/, "");
  }
  return "/api/v1";
}

function defaultProblemCode(status: number): string {
  if (status === 401) return "UNAUTHORIZED";
  if (status === 403) return "FORBIDDEN";
  if (status === 404) return "NOT_FOUND";
  if (status === 409) return "CONFLICT";
  if (status === 410) return "GONE";
  if (status === 422) return "VALIDATION_ERROR";
  if (status === 429) return "RATE_LIMITED";
  if (status >= 500) return "SERVER_ERROR";
  return "HTTP_ERROR";
}

function unauthorizedError(): ApiError {
  return new ApiError(
    401,
    { code: "UNAUTHORIZED", title: "Unauthorized", detail: "unauthorized" },
    "unauthorized",
  );
}

/** Parse a problem+json or text error response and throw a typed ApiError. */
async function apiFailure(res: Response, prefix: string): Promise<never> {
  const text = await res.text().catch(() => "");
  let body: Partial<ApiProblem> & { detail?: unknown } = {};
  try {
    if (text) body = JSON.parse(text) as Partial<ApiProblem>;
  } catch {
    body = {};
  }
  const code =
    typeof body.code === "string" && body.code ? body.code : defaultProblemCode(res.status);
  const title =
    typeof body.title === "string" && body.title
      ? body.title
      : res.statusText || "Request failed";
  const detail = typeof body.detail === "string" ? body.detail : text.slice(0, 300);
  const requestId =
    typeof body.request_id === "string" ? body.request_id : res.headers.get("X-Request-ID");
  const technical = text
    ? `${prefix} ${res.status}: ${text.slice(0, 300)}`
    : `${prefix} ${res.status}`;
  throw new ApiError(
    res.status,
    { code, title, detail, request_id: requestId },
    technical,
  );
}

function authHeader(): Record<string, string> {
  try {
    const token = localStorage.getItem("access_token");
    if (token) return { Authorization: `Bearer ${token}` };
  } catch {
    // ignore
  }
  return {};
}

async function apiFetch(path: string, init?: RequestInit): Promise<Response> {
  const base = getApiBase();
  // path should start with /
  const url = `${base}${path}`;
  const auth = authHeader();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...auth,
    ...((init?.headers as Record<string, string>) ?? {}),
  };
  const res = await fetch(url, { ...init, headers });
  if (res.status !== 401) {
    return res;
  }
  // Never refresh for auth endpoints (/auth/login, /auth/register,
  // /auth/refresh, /auth/logout) - preserves login plus register error
  // shapes and avoids loops on /auth/refresh itself.
  if (path.startsWith("/auth/")) {
    return res;
  }
  let refresh: string | null = null;
  try {
    refresh = localStorage.getItem("refresh_token");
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
      localStorage.removeItem("access_token");
    } catch {
      // ignore clear failure
    }
    try {
      localStorage.removeItem("refresh_token");
    } catch {
      // ignore clear failure
    }
    throw unauthorizedError();
  }
  let newAccess: string | undefined;
  let newRefresh: string | undefined;
  try {
    const data = (await refreshRes.json()) as Record<string, unknown>;
    newAccess = (data["access_token"] ?? data["access"]) as string | undefined;
    newRefresh = (data["refresh_token"] ?? data["refresh"]) as string | undefined;
  } catch {
    try {
      localStorage.removeItem("access_token");
    } catch {
      // ignore clear failure
    }
    try {
      localStorage.removeItem("refresh_token");
    } catch {
      // ignore clear failure
    }
    throw unauthorizedError();
  }
  if (!newAccess || !newRefresh) {
    try {
      localStorage.removeItem("access_token");
    } catch {
      // ignore clear failure
    }
    try {
      localStorage.removeItem("refresh_token");
    } catch {
      // ignore clear failure
    }
    throw unauthorizedError();
  }
  try {
    localStorage.setItem("access_token", newAccess);
  } catch {
    // ignore persist failure - still retry with in-memory token
  }
  try {
    localStorage.setItem("refresh_token", newRefresh);
  } catch {
    // ignore persist failure - still retry with in-memory token
  }
  // Retry the original request once with the new access token.
  const retryHeaders: Record<string, string> = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${newAccess}`,
    ...((init?.headers as Record<string, string>) ?? {}),
  };
  if (auth["Authorization"] && retryHeaders["Authorization"] === auth["Authorization"]) {
    retryHeaders["Authorization"] = `Bearer ${newAccess}`;
  }
  const retryRes = await fetch(url, { ...init, headers: retryHeaders });
  return retryRes;
}

export async function fetchCategories(): Promise<Category[]> {
  const res = await apiFetch("/categories");
  if (!res.ok) return apiFailure(res, "GET /categories failed");
  const data = (await res.json()) as Category[];
  return data;
}

/**
 * GET /categories/{slug} - load single category with current config (§13.1, §5.2).
 */
export async function getCategory(slug: string): Promise<Category> {
  const res = await apiFetch(`/categories/${slug}`);
  if (!res.ok) return apiFailure(res, "GET /categories/${slug} failed");
  const data = (await res.json()) as Category;
  return data;
}

export type CategoryConfigPatch = {
  default_radius_m?: number;
  max_accuracy_m?: number;
  [key: string]: unknown;
};

/**
 * PATCH /admin/categories/{slug} - edit category config without migration (§5.2, §13.1).
 * Sends {config} merged server-side into existing config.
 */
export async function patchCategoryConfig(
  slug: string,
  config: CategoryConfigPatch,
): Promise<Category> {
  const res = await apiFetch(`/admin/categories/${slug}`, {
    method: "PATCH",
    body: JSON.stringify({ config }),
  });
  if (!res.ok) return apiFailure(res, "PATCH /admin/categories/${slug} failed");
  const data = (await res.json()) as Category;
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
  if (!res.ok) return apiFailure(res, "GET /pois failed");
  const data = (await res.json()) as PoiFeatureCollection;
  return data;
}

export type RiverSpring = {
  river: string;
  spring: PoiFeature;
};

export async function fetchPoiById(id: number): Promise<PoiFeature> {
  const res = await apiFetch(`/pois/${id}`);
  if (!res.ok) return apiFailure(res, "GET /pois/${id} failed");
  return (await res.json()) as PoiFeature;
}

export async function fetchRiverSprings(poiId: number): Promise<RiverSpring[]> {
  const res = await apiFetch(`/pois/${poiId}/river-springs`);
  if (!res.ok) return apiFailure(res, "GET /pois/${poiId}/river-springs failed");
  const data = (await res.json()) as { items?: RiverSpring[] };
  return data.items ?? [];
}

/**
 * Load the full published dataset through the existing paged POI endpoint
 * per §10 + §13.3.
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
 * back to global loading otherwise (see usePois effectiveBbox).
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

export async function fetchAllPois(
  params: FetchPoisParams & { pageSize?: number; maxPages?: number },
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

/** Visits /me - for collected filter. Returns set of visited poi_ids. */
export async function fetchMyVisits(): Promise<
  { id: number; poi_id: number; visited_at?: string; distance_m?: number; client_uuid?: string }[]
> {
  const res = await apiFetch("/visits/me");
  if (res.status === 401) {
    // unauthenticated - return empty, caller handles
    throw unauthorizedError();
  }
  if (!res.ok) return apiFailure(res, "GET /visits/me failed");
  const data = await res.json();
  // API returns list [] for history (§13.2)
  if (Array.isArray(data))
    return data as {
      id: number;
      poi_id: number;
      visited_at?: string;
      distance_m?: number;
      client_uuid?: string;
    }[];
  // fallback: if wrapped
  if (data && Array.isArray((data as { visits?: unknown }).visits)) {
    return (data as { visits: { id: number; poi_id: number }[] }).visits;
  }
  return [];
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
  preferences?: UserPreferences;
};

export async function fetchMe(): Promise<MeResponse> {
  const res = await apiFetch("/me");
  if (!res.ok) return apiFailure(res, "GET /me failed");
  return (await res.json()) as MeResponse;
}

export async function patchMe(display_name: string): Promise<MeResponse> {
  const res = await apiFetch("/me", {
    method: "PATCH",
    body: JSON.stringify({ display_name }),
  });
  if (!res.ok) return apiFailure(res, "PATCH /me failed");
  return (await res.json()) as MeResponse;
}

export async function patchPreferences(
  preferences: UserPreferencesPatch,
): Promise<MeResponse> {
  const res = await apiFetch("/me/preferences", {
    method: "PATCH",
    body: JSON.stringify(preferences),
  });
  if (!res.ok) return apiFailure(res, "PATCH /me/preferences failed");
  return (await res.json()) as MeResponse;
}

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

export async function fetchStats(): Promise<StatsResponse> {
  const res = await apiFetch("/me/stats");
  if (!res.ok) return apiFailure(res, "GET /me/stats failed");
  return (await res.json()) as StatsResponse;
}

export async function fetchExport(): Promise<Record<string, unknown>> {
  const res = await apiFetch("/me/export");
  if (!res.ok) return apiFailure(res, "GET /me/export failed");
  return (await res.json()) as Record<string, unknown>;
}

export async function deleteMe(): Promise<{ detail: string; user_id: number }> {
  const res = await apiFetch("/me", { method: "DELETE" });
  if (!res.ok) return apiFailure(res, "DELETE /me failed");
  return (await res.json()) as { detail: string; user_id: number };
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
    const c = globalThis.crypto as unknown as { randomUUID?: () => string } | undefined;
    if (c && typeof c.randomUUID === "function") return c.randomUUID();
  } catch {
    // fall through to fallback
  }
  return `req-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** POST /visits - server-validated collect per §11.1 §13.1 §13.2 §9.4 §8.4. */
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

 /**
  * DELETE /visits/{id} - undo own recent visit per §13.1.
  * Sends DELETE with the stored bearer token via apiFetch, returns the
  * deleted id on 200, throws an Error containing status plus body snippet
  * on failure (403 forbidden, 404 not-found, 410 expired).
  */
export async function deleteVisit(visitId: number): Promise<number> {
  const res = await apiFetch(`/visits/${visitId}`, { method: "DELETE" });
  if (!res.ok) return apiFailure(res, "DELETE /visits/${visitId} failed");
  try {
    const data = (await res.json()) as { id?: unknown; deleted_id?: unknown };
    if (typeof data.deleted_id === "number") return data.deleted_id;
    if (typeof data.id === "number") return data.id;
  } catch {
    // empty body - fall through to visitId
  }
  return visitId;
}

/** GET /pois/{id}/visits - visit book, gated by authentication on the server. */
export async function fetchPoiVisitBook(poiId: number): Promise<PoiVisitBook> {
  const res = await apiFetch(`/pois/${poiId}/visits`);
  if (!res.ok) return apiFailure(res, "GET /pois/${poiId}/visits failed");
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
  if (!res.ok) return apiFailure(res, "PUT /visits/${visitId}/review failed");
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
  if (!res.ok) return apiFailure(res, "POST /visits/${visitId}/photos failed");
  return (await res.json()) as VisitPhoto;
}

/** Absolute or same-origin URL for a stored visit photo. */
export function visitPhotoUrl(photoId: string): string {
  return `${getApiBase()}/visit-photos/${encodeURIComponent(photoId)}`;
}

export type RegistrationMode = "open" | "invite";

export type AuthConfig = {
  registration_mode: RegistrationMode;
};

/** GET /auth/config - public switch between open and invite-only registration (§12). */
export async function fetchAuthConfig(): Promise<AuthConfig> {
  const res = await apiFetch("/auth/config");
  if (!res.ok) return apiFailure(res, "GET /auth/config failed");
  return (await res.json()) as AuthConfig;
}

export type InvitationValidation = {
  valid: boolean;
  reason?: string | null;
  email?: string | null;
  expires_at?: string | null;
};

/**
 * POST /auth/invitations/validate - check a token before the register form.
 * An unusable token answers 200 with valid false plus a reason, so callers
 * never treat it as a network failure.
 */
export async function validateInvitation(token: string): Promise<InvitationValidation> {
  const res = await apiFetch("/auth/invitations/validate", {
    method: "POST",
    body: JSON.stringify({ token }),
  });
  if (!res.ok) return apiFailure(res, "POST /auth/invitations/validate failed");
  return (await res.json()) as InvitationValidation;
}

export type InvitationRole = "user" | "admin";

export type InvitationCreateInput = {
  role?: InvitationRole;
  email?: string | null;
  expires_in_days?: number;
  note?: string | null;
};

export type InvitationCreated = {
  id: number;
  url: string;
  role: string;
  email: string | null;
  expires_at: string;
  created_at: string;
};

/**
 * POST /admin/invitations - create a single-use invitation (§12, §13.1).
 * The response url is the only place the raw token ever appears, so the
 * admin UI must show it once and never refetch it.
 */
export async function createInvitation(
  input: InvitationCreateInput = {},
): Promise<InvitationCreated> {
  const body: Record<string, unknown> = {
    role: input.role ?? "user",
    expires_in_days: input.expires_in_days ?? 7,
  };
  const email = input.email?.trim();
  if (email) body["email"] = email;
  const note = input.note?.trim();
  if (note) body["note"] = note;
  const res = await apiFetch("/admin/invitations", {
    method: "POST",
    body: JSON.stringify(body),
  });
  if (!res.ok) return apiFailure(res, "POST /admin/invitations failed");
  return (await res.json()) as InvitationCreated;
}

export type InvitationStatus = "pending" | "used" | "revoked" | "expired";
export type InvitationStatusFilter = InvitationStatus | "all";

export type InvitationItem = {
  id: number;
  role: string;
  email: string | null;
  note: string | null;
  status: InvitationStatus;
  created_by: string | null;
  used_by: string | null;
  created_at: string;
  expires_at: string;
  used_at: string | null;
  revoked_at: string | null;
};

export type InvitationListResponse = {
  items: InvitationItem[];
  total: number;
  limit: number;
  offset: number;
};

export type ListInvitationsParams = {
  status?: InvitationStatusFilter;
  limit?: number;
  offset?: number;
};

/** GET /admin/invitations - list invitations by derived status, no tokens. */
export async function listInvitations(
  params: ListInvitationsParams = {},
): Promise<InvitationListResponse> {
  const q = new URLSearchParams();
  q.set("status", params.status ?? "all");
  q.set("limit", String(params.limit ?? 50));
  q.set("offset", String(params.offset ?? 0));
  const res = await apiFetch(`/admin/invitations?${q.toString()}`);
  if (!res.ok) return apiFailure(res, "GET /admin/invitations failed");
  return (await res.json()) as InvitationListResponse;
}

/** POST /admin/invitations/{id}/revoke - revoke a pending or expired invite. */
export async function revokeInvitation(id: number): Promise<InvitationItem> {
  const res = await apiFetch(`/admin/invitations/${id}/revoke`, { method: "POST" });
  if (!res.ok) return apiFailure(res, "POST /admin/invitations/${id}/revoke failed");
  const data = (await res.json()) as { invitation: InvitationItem };
  return data.invitation;
}

export type AdminUser = {
  id: number;
  email: string;
  display_name: string;
  role: string;
  is_active: boolean;
  created_at: string | null;
  last_login_at: string | null;
  points: number;
  visit_count: number;
  last_visit_at: string | null;
};

export type AdminUserListResponse = {
  items: AdminUser[];
  total: number;
  limit: number;
  offset: number;
};

export type AdminUserStatusFilter = "all" | "active" | "inactive";

export type ListAdminUsersParams = {
  q?: string;
  status?: AdminUserStatusFilter;
  limit?: number;
  offset?: number;
};

/** GET /admin/users - search accounts plus submission and points counters. */
export async function listAdminUsers(
  params: ListAdminUsersParams = {},
): Promise<AdminUserListResponse> {
  const q = new URLSearchParams();
  if (params.q?.trim()) q.set("q", params.q.trim());
  q.set("status", params.status ?? "all");
  q.set("limit", String(params.limit ?? 50));
  q.set("offset", String(params.offset ?? 0));
  const res = await apiFetch(`/admin/users?${q.toString()}`);
  if (!res.ok) return apiFailure(res, "GET /admin/users failed");
  return (await res.json()) as AdminUserListResponse;
}

/** PATCH /admin/users/{id} - activate or deactivate an account. */
export async function patchAdminUser(
  userId: number,
  input: { is_active: boolean },
): Promise<AdminUser> {
  const res = await apiFetch(`/admin/users/${userId}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
  if (!res.ok) return apiFailure(res, "PATCH /admin/users/${userId} failed");
  return (await res.json()) as AdminUser;
}

export type AdminVisitStatus = "active" | "removed";

export type AdminVisit = {
  id: number;
  user_id: number;
  poi_id: number;
  poi_name: string | null;
  category_slug: string | null;
  visited_at: string | null;
  created_at: string | null;
  distance_m: number | null;
  rating: number | null;
  comment: string | null;
  is_verified: boolean;
  validation_code: string | null;
  status: AdminVisitStatus;
  removed_at: string | null;
  points: number;
};

export type AdminVisitListResponse = {
  user: AdminUser;
  items: AdminVisit[];
  total: number;
  limit: number;
  offset: number;
};

export type ListAdminVisitsParams = {
  limit?: number;
  offset?: number;
};

/** GET /admin/users/{id}/visits - all submissions, including rejected rows. */
export async function listAdminUserVisits(
  userId: number,
  params: ListAdminVisitsParams = {},
): Promise<AdminVisitListResponse> {
  const q = new URLSearchParams();
  q.set("limit", String(params.limit ?? 50));
  q.set("offset", String(params.offset ?? 0));
  const res = await apiFetch(`/admin/users/${userId}/visits?${q.toString()}`);
  if (!res.ok) return apiFailure(res, "GET /admin/users/${userId}/visits failed");
  return (await res.json()) as AdminVisitListResponse;
}

/** POST /admin/visits/{id}/reject - soft-delete a visit and reverse its points. */
export async function rejectAdminVisit(visitId: number): Promise<AdminVisit> {
  const res = await apiFetch(`/admin/visits/${visitId}/reject`, { method: "POST" });
  if (!res.ok) return apiFailure(res, "POST /admin/visits/${visitId}/reject failed");
  const data = (await res.json()) as { visit: AdminVisit };
  return data.visit;
}

export type RegisterResponse = {
  id: number;
  email: string;
  display_name: string;
  role: string;
  created_at: string | null;
};

/**
 * Register a new account per §12 + §13.1.
 * POSTs email plus password plus display name to /auth/register (201), then
 * auto-logins with the same credentials via POST /auth/login so
 * access/refresh tokens are stored. Duplicate-email (409 EMAIL_TAKEN) and
 * validation failures (422 VALIDATION_ERROR) throw as inline form errors
 * without navigation - the caller surfaces e.message inline.
 *
 * In invite mode the token is sent as invite_token; a missing or unusable
 * token answers 403 INVITE_REQUIRED or 410 INVITATION_USED and the form
 * stays on screen. Open mode omits the field entirely.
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
  if (!res.ok) return apiFailure(res, "Register failed");
  const data = (await res.json()) as RegisterResponse;
  // On 201 auto-login with the same credentials to store tokens.
  await login(email, password);
  return data;
}

export async function login(email: string, password: string): Promise<void> {
  const res = await apiFetch("/auth/login", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) return apiFailure(res, "Login failed");
  const data = (await res.json()) as {
    access_token?: string;
    access?: string;
    refresh_token?: string;
    refresh?: string;
  };
  const access = data.access_token ?? data.access;
  const refresh = data.refresh_token ?? data.refresh;
  if (!access) throw new Error("Login response missing access token");
  try {
    localStorage.setItem("access_token", access);
    if (refresh) localStorage.setItem("refresh_token", refresh);
  } catch {
    // ignore
  }
}

export function logoutLocal(): void {
  try {
    localStorage.removeItem("access_token");
    localStorage.removeItem("refresh_token");
  } catch {
    // ignore
  }
}

export function isAuthenticated(): boolean {
  try {
    return !!localStorage.getItem("access_token");
  } catch {
    return false;
  }
}

/** Helper to build mapy.cz link for a POI. */
export function mapyCzUrl(lon: number, lat: number, name?: string): string {
  // https://mapy.cz/turisticka?ds=1&id=... or x=lon y=lat
  const q = name ? encodeURIComponent(name) : `${lat},${lon}`;
  return `https://mapy.cz/turisticka?ds=1&x=${lon}&y=${lat}&z=16&q=${q}`;
}

export function haversineMeters(
  a: { lat: number; lon: number },
  b: { lat: number; lon: number },
): number {
  // duplicated from packages/shared geo for standalone use without import mapping in build
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const s =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

export type StagingItem = {
  id: number;
  category_slug: string;
  name: string;
  lon: number;
  lat: number;
  geometry?: { type: "Point"; coordinates: [number, number] };
  source: string;
  source_id?: string | null;
  source_version?: string | null;
  confidence: string;
  metadata?: Record<string, unknown> | null;
  status: string;
  reason?: string | null;
  created_at?: string | null;
};

export type StagingListResponse = {
  items: StagingItem[];
  total: number;
  limit?: number;
  offset?: number;
};

export type StagingReviewAction = "approve" | "reject";

export type StagingReviewCoords = {
  lat: number;
  lon: number;
};

export type StagingCandidatePoint = {
  id: number;
  name: string;
  category_slug: string;
  confidence: string;
  lon: number;
  lat: number;
  source: string;
  source_id?: string | null;
  reason?: string | null;
};

export type StagingCandidatesResponse = {
  items: StagingCandidatePoint[];
  total: number;
};

/** GET /admin/staging/candidates - compact pending staging points for admin map. */
export async function fetchStagingCandidates(): Promise<StagingCandidatesResponse> {
  const res = await apiFetch("/admin/staging/candidates");
  if (!res.ok) return apiFailure(res, "GET /admin/staging/candidates failed");
  return (await res.json()) as StagingCandidatesResponse;
}

/** GET /admin/staging?status=&limit=&offset=&name= - admin staging review list (§6.4, §13.1). */
export async function listStaging(
  status = "pending",
  limit = 20,
  offset = 0,
  name?: string,
): Promise<StagingListResponse> {
  const q = new URLSearchParams();
  if (status) q.set("status", status);
  if (limit != null) q.set("limit", String(limit));
  if (offset != null) q.set("offset", String(offset));
  const trimmedName = name?.trim();
  if (trimmedName) q.set("name", trimmedName);
  const suffix = q.toString() ? `?${q.toString()}` : "";
  const res = await apiFetch(`/admin/staging${suffix}`);
  if (!res.ok) return apiFailure(res, "GET /admin/staging failed");
  const data = (await res.json()) as StagingListResponse;
  return data;
}

/** PATCH /admin/staging/{id} - approve publishes, reject hides (§6.4, §13.1). */
export async function reviewStaging(
  id: number,
  action: StagingReviewAction,
  coords?: StagingReviewCoords,
): Promise<unknown> {
  const payload: Record<string, unknown> = { action };
  if (coords) {
    payload.lat = coords.lat;
    payload.lon = coords.lon;
  }
  const res = await apiFetch(`/admin/staging/${id}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
  if (!res.ok) return apiFailure(res, "PATCH /admin/staging/${id} failed");
  try {
    return (await res.json()) as unknown;
  } catch {
    return null;
  }
}

export type PatchPoiInput = {
  lat: number;
  lon: number;
};

/**
 * PATCH /admin/pois/{id} - admin published-POI move-pin correction (§13.1, §5.4).
 * Moves a published pin to new WGS84 coords. Validates lat/lon client-side
 * per §8.5 before any network call so disputed-pin typos never hit the API.
 */
export async function patchPoi(poiId: number, input: PatchPoiInput): Promise<unknown> {
  const lat = (input as PatchPoiInput | undefined)?.lat;
  const lon = (input as PatchPoiInput | undefined)?.lon;
  if (typeof lat !== "number" || Number.isNaN(lat) || lat < -90 || lat > 90) {
    throw new Error(`Invalid lat ${String(lat)}: must be a number in [-90, 90]`);
  }
  if (typeof lon !== "number" || Number.isNaN(lon) || lon < -180 || lon > 180) {
    throw new Error(`Invalid lon ${String(lon)}: must be a number in [-180, 180]`);
  }
  const res = await apiFetch(`/admin/pois/${poiId}`, {
    method: "PATCH",
    body: JSON.stringify({ lat, lon }),
  });
  if (!res.ok) return apiFailure(res, "PATCH /admin/pois/${poiId} failed");
  try {
    return (await res.json()) as unknown;
  } catch {
    return null;
  }
}

export type PoiAdminStatus = "published" | "hidden";

/**
 * PATCH /admin/pois/{id} - admin published-POI hide plus restore (§13.1, §5.4).
 * Hides bad duplicates (hidden) or restores them to published. Validates
 * status client-side per §8.5 before any network call so invalid statuses
 * never hit the API.
 */
export async function setPoiStatus(poiId: number, status: PoiAdminStatus): Promise<unknown> {
  if (status !== "published" && status !== "hidden") {
    throw new Error(`Invalid status ${String(status)}: must be published or hidden`);
  }
  const res = await apiFetch(`/admin/pois/${poiId}`, {
    method: "PATCH",
    body: JSON.stringify({ status }),
  });
  if (!res.ok) return apiFailure(res, "PATCH /admin/pois/${poiId} failed");
  try {
    return (await res.json()) as unknown;
  } catch {
    return null;
  }
}

export type IngestRunOptions = {
  limit?: number | null;
  source?: string;
  dryRun?: boolean;
  dry_run?: boolean;
  "dry-run"?: boolean;
  fixture?: string | null;
};

export type IngestRunResult = {
  mode: string;
  stats: { raw: number; filtered: number; deduped: number; kept: number };
  confidence: { high: number; medium: number; low: number; review_required: number };
  inserted: number;
  skipped_exists: number;
  skipped_nearby: number;
  updated: number;
  fixture?: string;
  source?: string;
};

export type IngestStatusResponse = {
  pending: number;
  approved: number;
  rejected: number;
  total: number;
  by_confidence: { high: number; medium: number; low: number };
  by_source: Record<string, number>;
  last_run: { at: string; mode: string; inserted: number } | null;
};

/** GET /admin/ingest/status - staging counts plus last run (§6.4, §13.1). */
export async function getIngestStatus(status?: string): Promise<IngestStatusResponse> {
  const q = new URLSearchParams();
  if (status) q.set("status", status);
  const suffix = q.toString() ? `?${q.toString()}` : "";
  const res = await apiFetch(`/admin/ingest/status${suffix}`);
  if (!res.ok) return apiFailure(res, "GET /admin/ingest/status failed");
  const data = (await res.json()) as IngestStatusResponse;
  return data;
}

/**
 * POST /admin/ingest/run - run staging pipeline (§6.4, §13.1).
 * Sends limit plus source plus dry-run; dry_run alias is sent alongside
 * dry-run so both backend spellings are covered. Invalid limit or source
 * yields 422 which the caller surfaces as an error state.
 */
export async function runIngest(opts?: IngestRunOptions): Promise<IngestRunResult> {
  const o = (opts ?? {}) as IngestRunOptions & Record<string, unknown>;
  const body: Record<string, unknown> = {};
  if (o.limit != null) body["limit"] = o.limit;
  if (typeof o.source === "string" && o.source.length > 0) body["source"] = o.source;
  if (typeof o.fixture === "string" && (o.fixture as string).length > 0)
    body["fixture"] = o.fixture;
  // dry-run flag: accept dryRun plus dry_run plus dry-run aliases, send both spellings.
  const dryRaw = o.dryRun ?? o.dry_run ?? o["dry-run"];
  const dryFlag = dryRaw === true;
  body["dry_run"] = dryFlag;
  body["dry-run"] = dryFlag;
  // limit plus source plus dry-run are now in body for POST /admin/ingest/run
  const res = await apiFetch("/admin/ingest/run", {
    method: "POST",
    body: JSON.stringify(body),
  });
  if (!res.ok) return apiFailure(res, "POST /admin/ingest/run failed");
  const data = (await res.json()) as IngestRunResult;
  return data;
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

/** GET /leaderboard - public ranked board per §13.1. */
export async function fetchLeaderboard(
  params: FetchLeaderboardParams = {},
): Promise<LeaderboardResponse> {
  const res = await apiFetch(`/leaderboard?${leaderboardQuery(params)}`);
  if (!res.ok) return apiFailure(res, "GET /leaderboard failed");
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
  if (!res.ok) return apiFailure(res, "GET /leaderboard/me failed");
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
  if (!res.ok) return apiFailure(res, "GET /points/me failed");
  return (await res.json()) as PointsHistoryResponse;
}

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

export type AchievementsMeResponse = {
  earned: EarnedAchievement[];
  rivers: RiverAchievement[];
  activities: ActivityAchievement[];
  summary: AchievementsSummary;
};

/** GET /achievements/me - earned badges plus river and activity progress for the profile. */
export async function fetchMyAchievements(): Promise<AchievementsMeResponse> {
  const res = await apiFetch("/achievements/me");
  if (!res.ok) return apiFailure(res, "GET /achievements/me failed");
  return (await res.json()) as AchievementsMeResponse;
}

/** Check if bbox string is valid and within 2deg limit (§13.3). Returns true if usable. */
export function isBboxUsable(bbox: string | null | undefined): boolean {
  if (!bbox) return false;
  const parts = bbox.split(",").map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return false;
  const [minLon, minLat, maxLon, maxLat] = parts;
  if (minLon >= maxLon || minLat >= maxLat) return false;
  if (minLon < -180 || maxLon > 180 || minLat < -90 || maxLat > 90) return false;
  const width = maxLon - minLon;
  const height = maxLat - minLat;
  if (width > 2 || height > 2) return false;
  return true;
}
