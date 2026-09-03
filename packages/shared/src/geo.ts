// Shared geo utils - haversine for optimistic UI before server check (§9.3, §10)
// Server is source of truth via PostGIS ST_Distance geography (§11), this is client-side only.

export function haversineMeters(
  a: { lat: number; lon: number },
  b: { lat: number; lon: number },
): number {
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

export function bboxFromCenter(
  center: { lat: number; lon: number },
  radiusM: number,
): [number, number, number, number] {
  // [minLon, minLat, maxLon, maxLat] - naive equirectangular, good enough for CZ bbox helper
  const degLat = radiusM / 111320;
  const degLon = radiusM / (111320 * Math.cos((center.lat * Math.PI) / 180));
  return [
    center.lon - degLon,
    center.lat - degLat,
    center.lon + degLon,
    center.lat + degLat,
  ];
}

export function isValidBbox(bbox: string): boolean {
  const parts = bbox.split(",").map(Number);
  if (parts.length !== 4 || parts.some(Number.isNaN)) return false;
  const [minLon, minLat, maxLon, maxLat] = parts;
  return (
    minLon >= -180 &&
    maxLon <= 180 &&
    minLat >= -90 &&
    maxLat <= 90 &&
    minLon < maxLon &&
    minLat < maxLat
  );
}
