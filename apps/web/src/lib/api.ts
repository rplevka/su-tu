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
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...authHeader(),
    ...((init?.headers as Record<string, string>) ?? {}),
  };
  const res = await fetch(url, { ...init, headers });
  return res;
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

export async function fetchPoiById(id: number): Promise<PoiFeature> {
  const res = await apiFetch(`/pois/${id}`);
  if (!res.ok) throw new Error(`GET /pois/${id} failed ${res.status}`);
  return (await res.json()) as PoiFeature;
}

/** Visits /me - for collected filter. Returns set of visited poi_ids. */
export async function fetchMyVisits(): Promise<
  { id: number; poi_id: number; visited_at?: string; distance_m?: number; client_uuid?: string }[]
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
