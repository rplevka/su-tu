// Typed API client placeholder — shares Zod schemas with API openapi (§18)

// TODO: generate from OpenAPI or hand-write typed fetch wrapper for
// GET /pois?bbox=, POST /visits, GET /categories, etc. per §13.

export const API_BASE = "/api/v1";

export function poisUrl(params: {
  bbox: string;
  category?: string;
  status?: string;
  search?: string;
  limit?: number;
  offset?: number;
}) {
  const q = new URLSearchParams();
  q.set("bbox", params.bbox);
  if (params.category) q.set("category", params.category);
  if (params.status) q.set("status", params.status);
  if (params.search) q.set("search", params.search);
  if (params.limit) q.set("limit", String(params.limit));
  if (params.offset) q.set("offset", String(params.offset));
  return `${API_BASE}/pois?${q.toString()}`;
}
