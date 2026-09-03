/**
 * Mobile read-only API client per 13.1 + 10 + 13.3 + 9.2.
 * Mirrors apps/web/src/lib/api.ts read paths only: fetchPois,
 * fetchCategories, fetchMyVisits. No write paths here.
 * Auth uses expo-secure-store bearer token. No Collect yet.
 */

import * as SecureStore from "expo-secure-store";
import { isValidBbox } from "@su-tu/shared";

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

export type MyVisit = {
  id: number;
  poi_id: number;
  visited_at?: string;
  distance_m?: number;
  client_uuid?: string;
};

export function getApiBase(): string {
  const envUrl =
    typeof process !== "undefined"
      ? (process.env as Record<string, string | undefined>)["EXPO_PUBLIC_API_URL"]
      : undefined;
  if (envUrl && envUrl.length > 0) {
    return envUrl.replace(/\/$/, "");
  }
  // Matches app.json extra.apiUrl for local dev against docker stack
  return "http://localhost:8000/api/v1";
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
