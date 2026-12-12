/**
 * Map helpers per §10 - base tiles + bbox + circle generation for accuracy display.
 */

export const CZ_CENTER: [number, number] = [15.5, 49.8];
export const CZ_ZOOM = 7;

/** GeoJSON polygon feature shape returned by circlePolygon for map sources. */
export type PolygonFeature = {
  type: "Feature";
  geometry: { type: "Polygon"; coordinates: [number, number][][] };
  properties: Record<string, unknown>;
};

export function circlePolygon(
  lon: number,
  lat: number,
  radiusM: number,
  steps = 64,
): PolygonFeature {
  const coords: [number, number][] = [];
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const toDeg = (r: number) => (r * 180) / Math.PI;
  const latRad = toRad(lat);
  const lonRad = toRad(lon);
  const d = radiusM / R;
  for (let i = 0; i <= steps; i++) {
    const bearing = (i * 360) / steps;
    const br = toRad(bearing);
    const lat2 = Math.asin(
      Math.sin(latRad) * Math.cos(d) + Math.cos(latRad) * Math.sin(d) * Math.cos(br),
    );
    const lon2 =
      lonRad +
      Math.atan2(
        Math.sin(br) * Math.sin(d) * Math.cos(latRad),
        Math.cos(d) - Math.sin(latRad) * Math.sin(lat2),
      );
    coords.push([toDeg(lon2), toDeg(lat2)]);
  }
  return {
    type: "Feature",
    geometry: { type: "Polygon", coordinates: [coords] },
    properties: {},
  };
}

export function bboxFromMapBounds(bounds: {
  getWest(): number;
  getSouth(): number;
  getEast(): number;
  getNorth(): number;
}): string {
  return [
    bounds.getWest().toFixed(5),
    bounds.getSouth().toFixed(5),
    bounds.getEast().toFixed(5),
    bounds.getNorth().toFixed(5),
  ].join(",");
}
