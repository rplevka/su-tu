/**
 * Typed API client per §13.1 + §10 + §18 shared contracts.
 * Uses packages/shared Zod schemas but validates leniently client-side.
 */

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
      localStorage.removeItem("access_token");
    } catch {
      // ignore clear failure
    }
    try {
      localStorage.removeItem("refresh_token");
    } catch {
      // ignore clear failure
    }
    throw new Error("unauthorized");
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
    throw new Error("unauthorized");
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
  if (!res.ok) {
    throw new Error(`GET /categories failed: ${res.status}`);
  }
  const data = (await res.json()) as Category[];
  return data;
}

/**
 * GET /categories/{slug} - load single category with current config (§13.1, §5.2).
 */
export async function getCategory(slug: string): Promise<Category> {
  const res = await apiFetch(`/categories/${slug}`);
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`GET /categories/${slug} failed ${res.status}: ${t.slice(0, 300)}`);
  }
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
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`PATCH /admin/categories/${slug} failed ${res.status}: ${t.slice(0, 300)}`);
  }
  const data = (await res.json()) as Category;
  return data;
}

export type CollectedFilter = "all" | "collected" | "not_collected";
export type PoiMapMode = "points" | "clusters";
export type PoiClusterProperties = {
  cell_id: string;
  cluster: true;
  count: number;
  category_counts: Record<string, number>;
};
export type PoiClusterFeature = {
  type: "Feature";
  geometry: { type: "Point"; coordinates: [number, number] };
  properties: PoiClusterProperties;
};
export type PoiMapResponse =
  | {
      type: "FeatureCollection";
      mode: "points";
      features: PoiFeature[];
      total: number;
      bbox: string;
      zoom: number;
      truncated: boolean;
    }
  | {
      type: "FeatureCollection";
      mode: "clusters";
      features: PoiClusterFeature[];
      total: number;
      bbox: string;
      zoom: number;
      truncated: boolean;
    };

export type FetchPoisParams = {
  bbox?: string | null;
  category?: string | null;
  status?: string;
  search?: string | null;
  collected?: CollectedFilter;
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
  if (params.collected && params.collected !== "all") q.set("collected", params.collected);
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

export type FetchPoiMapParams = {
  bbox: string;
  zoom: number;
  category?: string | null;
  collected?: CollectedFilter | null;
};

/** GET /pois/map - viewport points or grid clusters per §13.1. */
export async function fetchPoiMap(params: FetchPoiMapParams): Promise<PoiMapResponse> {
  const q = new URLSearchParams();
  q.set("bbox", params.bbox);
  q.set("zoom", String(params.zoom));
  q.set("status", "published");
  if (params.category) q.set("category", params.category);
  if (params.collected && params.collected !== "all") q.set("collected", params.collected);
  const res = await apiFetch(`/pois/map?${q.toString()}`);
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`GET /pois/map failed ${res.status}: ${text.slice(0, 200)}`);
  }
  return (await res.json()) as PoiMapResponse;
}

export type FetchPoisNearParams = {
  lat: number;
  lon: number;
  radiusM?: number;
  category?: string | null;
  status?: string;
  collected?: CollectedFilter | null;
  limit?: number;
  offset?: number;
};

/** GET /pois/near - POIs ordered by distance from a point per §13.1. */
export async function fetchPoisNear(
  params: FetchPoisNearParams,
): Promise<PoiFeatureCollection> {
  const q = new URLSearchParams();
  q.set("lat", String(params.lat));
  q.set("lon", String(params.lon));
  q.set("radius_m", String(params.radiusM ?? 500000));
  if (params.category) q.set("category", params.category);
  q.set("status", params.status ?? "published");
  if (params.collected && params.collected !== "all") q.set("collected", params.collected);
  if (params.limit != null) q.set("limit", String(params.limit));
  if (params.offset != null) q.set("offset", String(params.offset));
  const res = await apiFetch(`/pois/near?${q.toString()}`);
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`GET /pois/near failed ${res.status}: ${text.slice(0, 200)}`);
  }
  return (await res.json()) as PoiFeatureCollection;
}

export async function fetchPoiById(id: number): Promise<PoiFeature> {
  const res = await apiFetch(`/pois/${id}`);
  if (!res.ok) throw new Error(`GET /pois/${id} failed ${res.status}`);
  return (await res.json()) as PoiFeature;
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
  {
    id: number;
    poi_id: number;
    visited_at?: string;
    distance_m?: number;
    client_uuid?: string;
    poi_name?: string | null;
    poi_category_slug?: string | null;
  }[]
> {
  const res = await apiFetch("/visits/me");
  if (res.status === 401) {
    // unauthenticated - return empty, caller handles
    throw new Error("unauthorized");
  }
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`GET /visits/me failed ${res.status} ${t.slice(0, 200)}`);
  }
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

export type MeResponse = {
  id: number;
  email: string;
  display_name: string;
  role: string;
  created_at: string | null;
  is_active: boolean;
};

export async function fetchMe(): Promise<MeResponse> {
  const res = await apiFetch("/me");
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`GET /me failed ${res.status} ${t.slice(0, 200)}`);
  }
  return (await res.json()) as MeResponse;
}

export async function patchMe(display_name: string): Promise<MeResponse> {
  const res = await apiFetch("/me", {
    method: "PATCH",
    body: JSON.stringify({ display_name }),
  });
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`PATCH /me failed ${res.status} ${t.slice(0, 200)}`);
  }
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
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`GET /me/stats failed ${res.status} ${t.slice(0, 200)}`);
  }
  return (await res.json()) as StatsResponse;
}

export async function fetchExport(): Promise<Record<string, unknown>> {
  const res = await apiFetch("/me/export");
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`GET /me/export failed ${res.status} ${t.slice(0, 200)}`);
  }
  return (await res.json()) as Record<string, unknown>;
}

export async function deleteMe(): Promise<{ detail: string; user_id: number }> {
  const res = await apiFetch("/me", { method: "DELETE" });
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`DELETE /me failed ${res.status} ${t.slice(0, 200)}`);
  }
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
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`DELETE /visits/${visitId} failed ${res.status}: ${t.slice(0, 300)}`);
  }
  try {
    const data = (await res.json()) as { id?: unknown; deleted_id?: unknown };
    if (typeof data.deleted_id === "number") return data.deleted_id;
    if (typeof data.id === "number") return data.id;
  } catch {
    // empty body - fall through to visitId
  }
  return visitId;
}

export type RegistrationMode = "open" | "invite";

export type AuthConfig = {
  registration_mode: RegistrationMode;
};

/** GET /auth/config - public switch between open and invite-only registration (§12). */
export async function fetchAuthConfig(): Promise<AuthConfig> {
  const res = await apiFetch("/auth/config");
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`GET /auth/config failed ${res.status}: ${t.slice(0, 300)}`);
  }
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
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`POST /auth/invitations/validate failed ${res.status}: ${t.slice(0, 300)}`);
  }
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
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`POST /admin/invitations failed ${res.status}: ${t.slice(0, 300)}`);
  }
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
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`GET /admin/invitations failed ${res.status}: ${t.slice(0, 300)}`);
  }
  return (await res.json()) as InvitationListResponse;
}

/** POST /admin/invitations/{id}/revoke - revoke a pending or expired invite. */
export async function revokeInvitation(id: number): Promise<InvitationItem> {
  const res = await apiFetch(`/admin/invitations/${id}/revoke`, { method: "POST" });
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`POST /admin/invitations/${id}/revoke failed ${res.status}: ${t.slice(0, 300)}`);
  }
  const data = (await res.json()) as { invitation: InvitationItem };
  return data.invitation;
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
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`Register failed ${res.status} ${t.slice(0, 300)}`);
  }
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
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`Login failed ${res.status} ${t.slice(0, 300)}`);
  }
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

/** GET /admin/staging?status=&limit=&offset= - admin staging review list (§6.4, §13.1). */
export async function listStaging(
  status = "pending",
  limit = 20,
  offset = 0,
): Promise<StagingListResponse> {
  const q = new URLSearchParams();
  if (status) q.set("status", status);
  if (limit != null) q.set("limit", String(limit));
  if (offset != null) q.set("offset", String(offset));
  const suffix = q.toString() ? `?${q.toString()}` : "";
  const res = await apiFetch(`/admin/staging${suffix}`);
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`GET /admin/staging failed ${res.status}: ${t.slice(0, 300)}`);
  }
  const data = (await res.json()) as StagingListResponse;
  return data;
}

/** PATCH /admin/staging/{id} - approve publishes, reject hides (§6.4, §13.1). */
export async function reviewStaging(
  id: number,
  action: StagingReviewAction,
): Promise<unknown> {
  const res = await apiFetch(`/admin/staging/${id}`, {
    method: "PATCH",
    body: JSON.stringify({ action }),
  });
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`PATCH /admin/staging/${id} failed ${res.status}: ${t.slice(0, 300)}`);
  }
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
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`PATCH /admin/pois/${poiId} failed ${res.status}: ${t.slice(0, 300)}`);
  }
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
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`PATCH /admin/pois/${poiId} failed ${res.status}: ${t.slice(0, 300)}`);
  }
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
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`GET /admin/ingest/status failed ${res.status}: ${t.slice(0, 300)}`);
  }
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
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`POST /admin/ingest/run failed ${res.status}: ${t.slice(0, 300)}`);
  }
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
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`GET /points/me failed ${res.status}: ${t.slice(0, 300)}`);
  }
  return (await res.json()) as PointsHistoryResponse;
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
