/**
 * Public POI share URLs. Mirrors the web map's ?poi=<id> deep link so a
 * shared link opens the selected POI on the web map.
 */

import { webOriginFromApiBase } from "./apiBase.ts";

export { webOriginFromApiBase };

export function buildPoiShareUrl(poiId: number, apiBase: string): string {
  return `${webOriginFromApiBase(apiBase)}/?poi=${encodeURIComponent(String(poiId))}`;
}
