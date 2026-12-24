import { z } from "zod";

// §13 API Design + §11 GPS Validation + Appendix B Shared Package Example
// Single source of truth for contracts - used by API (openapi), web, mobile (§18).

export const GpsFixSchema = z.object({
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
  accuracy: z.number().positive().max(200),
  timestamp: z.string().datetime(),
});
export type GpsFix = z.infer<typeof GpsFixSchema>;

export const CategorySlugSchema = z.string().regex(/^[a-z0-9-]+$/);
export const CategorySchema = z.object({
  id: z.number(),
  slug: CategorySlugSchema,
  name: z.string(),
  name_en: z.string().nullable().optional(),
  icon: z.string(),
  color: z.string(),
  sort_order: z.number(),
  config: z.record(z.string(), z.unknown()),
  is_enabled: z.boolean(),
});
export type Category = z.infer<typeof CategorySchema>;

export const PoiSchema = z.object({
  id: z.number(),
  category_id: z.number(),
  category_slug: z.string(),
  slug: z.string().nullable(),
  name: z.string(),
  alt_names: z.array(z.string()).nullable().optional(),
  description: z.string().nullable().optional(),
  // GeoJSON: [lon, lat] per Appendix B
  geom: z.tuple([z.number(), z.number()]),
  accuracy_m: z.number().nullable().optional(),
  source: z.string(),
  source_id: z.string().nullable().optional(),
  confidence: z.enum(["high", "medium", "low"]),
  status: z.enum(["published", "hidden", "pending"]),
  metadata: z.record(z.string(), z.unknown()),
  distance_m: z.number().optional(),
  points_value: z.number().optional(),
});
export type Poi = z.infer<typeof PoiSchema>;

export const VisitRequestSchema = z.object({
  poi_id: z.number(),
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
  accuracy: z.number().positive().max(200),
  timestamp: z.string().datetime(),
  client_uuid: z.string().uuid(),
  is_mock: z.boolean().optional(),
  speed_mps: z.number().nullable().optional(),
});
export type VisitRequest = z.infer<typeof VisitRequestSchema>;

export const VisitSchema = z.object({
  id: z.number(),
  poi_id: z.number(),
  was_already_collected: z.boolean().optional(),
  distance_m: z.number(),
  visited_at: z.string().datetime(),
});
export type Visit = z.infer<typeof VisitSchema>;

// RFC 7807 problem+json (§8.4)
export const ProblemSchema = z.object({
  type: z.string(),
  title: z.string(),
  detail: z.string(),
  code: z.string(),
});
export type Problem = z.infer<typeof ProblemSchema>;
