/** Build the canonical POI deep link shared by web and mobile. */
export function buildPoiShareUrl(poiId: number, origin: string): string {
  const base = origin.replace(/\/+$/, "");
  return `${base}/?poi=${encodeURIComponent(String(poiId))}`;
}
