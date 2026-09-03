import type { StyleSpecification } from "maplibre-gl";

/**
 * Minimal tile provider registry per §10.
 *
 * Only OSM raster is shipped in v1. Add a future provider by adding one
 * entry to `providerRegistry` - call sites resolve everything through
 * `getProvider` / `buildRasterStyle` / `resolveMapStyle` so no component
 * changes are needed.
 */

export const OSM_PROVIDER_ID = "osm";
export const OSM_TILE_TEMPLATE = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
export const OSM_ATTRIBUTION = "© OpenStreetMap contributors";
export const OSM_TILE_SIZE = 256;

export type MapProvider = {
  /** Stable registry key, e.g. "osm". */
  id: string;
  /** Human readable label, e.g. "OpenStreetMap". */
  label: string;
  /** Credit string rendered in the map footer. */
  attribution: string;
  /** Raster tile template with {z}/{x}/{y} placeholders. */
  tileTemplate: string;
  /** Raster tile size in pixels. */
  tileSize: number;
  /** Style builder returning a full MapLibre style for this provider. */
  buildStyle: () => StyleSpecification;
};

/**
 * Produce a MapLibre v8 raster style from a registry entry.
 * Generic over any provider - new entries flow through with no call site changes.
 */
export function buildRasterStyle(provider: MapProvider): StyleSpecification {
  return {
    version: 8,
    name: provider.label,
    sources: {
      [provider.id]: {
        type: "raster",
        tiles: [provider.tileTemplate],
        tileSize: provider.tileSize,
        attribution: provider.attribution,
        maxzoom: 19,
      },
    },
    layers: [
      {
        id: provider.id,
        type: "raster",
        source: provider.id,
      },
    ],
  } as unknown as StyleSpecification;
}

function createOsmProvider(): MapProvider {
  const provider: MapProvider = {
    id: OSM_PROVIDER_ID,
    label: "OpenStreetMap",
    attribution: OSM_ATTRIBUTION,
    tileTemplate: OSM_TILE_TEMPLATE,
    tileSize: OSM_TILE_SIZE,
    buildStyle: () => buildRasterStyle(provider),
  };
  return provider;
}

export const osmProvider: MapProvider = createOsmProvider();

/**
 * Provider registry. v1 ships only `osm`.
 */
export const providerRegistry: Record<string, MapProvider> = {
  [osmProvider.id]: osmProvider,
};

// Aliases so future imports can use any conventional name.
export const mapProviders: Record<string, MapProvider> = providerRegistry;
export const providers: Record<string, MapProvider> = providerRegistry;
export const MAP_PROVIDERS: Record<string, MapProvider> = providerRegistry;
export const registry: Record<string, MapProvider> = providerRegistry;

export const DEFAULT_PROVIDER_ID = OSM_PROVIDER_ID;

/** List all registered providers. */
export function listProviders(): MapProvider[] {
  return Object.values(providerRegistry);
}

function readEnv(name: string): string | undefined {
  try {
    const metaEnv = (import.meta as unknown as { env?: Record<string, string | undefined> })
      ?.env?.[name];
    if (typeof metaEnv === "string" && metaEnv !== "") return metaEnv;
    if (typeof metaEnv === "string" && metaEnv === "") return metaEnv;
  } catch {
    // ignore - fall through to process.env
  }
  try {
    const nodeEnv =
      typeof process !== "undefined"
        ? (process.env as Record<string, string | undefined>)[name]
        : undefined;
    if (typeof nodeEnv === "string") return nodeEnv;
  } catch {
    // ignore
  }
  return undefined;
}

/**
 * Resolve a provider by id, falling back to `osm` on unknown/empty ids.
 */
export function getProvider(id?: string | null): MapProvider {
  if (id && providerRegistry[id]) return providerRegistry[id];
  return providerRegistry[OSM_PROVIDER_ID];
}

/** Active provider id from env (VITE_MAP_PROVIDER), defaulting to `osm`. */
export function getActiveProviderId(explicitId?: string | null): string {
  if (explicitId && explicitId.trim() !== "") return explicitId;
  const fromEnv = readEnv("VITE_MAP_PROVIDER");
  if (fromEnv && fromEnv.trim() !== "") return fromEnv;
  return DEFAULT_PROVIDER_ID;
}

/** Active provider, falling back to `osm` on unknown ids. */
export function getActiveProvider(explicitId?: string | null): MapProvider {
  return getProvider(getActiveProviderId(explicitId));
}

/** Active provider attribution for the map footer. */
export function getActiveAttribution(explicitId?: string | null): string {
  return getActiveProvider(explicitId).attribution;
}

/**
 * Resolve the MapLibre style to use.
 *
 * A full style URL override in VITE_MAP_STYLE wins untouched when set
 * (non-blank). Otherwise build a raster style from the active registry entry.
 */
export function resolveMapStyle(
  styleUrlOverride?: string | null,
  providerId?: string | null,
): string | StyleSpecification {
  const raw = styleUrlOverride !== undefined ? styleUrlOverride : readEnv("VITE_MAP_STYLE");
  if (typeof raw === "string" && raw.trim() !== "") return raw;
  return buildRasterStyle(getActiveProvider(providerId));
}
