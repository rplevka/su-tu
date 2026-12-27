/**
 * Public POI share URLs. Mirrors the web map's ?poi=<id> deep link so a
 * shared link opens the selected POI on the web map.
 */

const FALLBACK_WEB_ORIGIN = "https://su-tu.lan.plevka.cz";

export function webOriginFromApiBase(apiBase: string): string {
  try {
    const parsed = new URL(apiBase);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return FALLBACK_WEB_ORIGIN;
    }
    const path = parsed.pathname.replace(/\/api\/v1\/?$/, "").replace(/\/$/, "");
    return `${parsed.origin}${path}`;
  } catch {
    return FALLBACK_WEB_ORIGIN;
  }
}

export function buildPoiShareUrl(poiId: number, apiBase: string): string {
  return `${webOriginFromApiBase(apiBase)}/?poi=${encodeURIComponent(String(poiId))}`;
}
