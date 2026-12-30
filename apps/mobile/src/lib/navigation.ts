/**
 * Pure navigation helpers for the mobile map: bearing, line-of-sight status,
 * external geo URI handoff and lock-screen notification copy.
 */

import { formatDistance, type Units } from "./units.ts";

export type NavigationTarget = {
  id: number;
  name: string;
  lat: number;
  lon: number;
};

export type NavigationFix = {
  lat: number;
  lon: number;
  accuracy?: number | null;
};

export type NavigationStatus = {
  distanceM: number;
  bearingDeg: number;
  relativeDeg: number;
  arrow: string;
};

const ARROWS = ["↑", "↗", "→", "↘", "↓", "↙", "←", "↖"];

export function normalizeBearing(deg: number): number {
  if (!Number.isFinite(deg)) return 0;
  return ((deg % 360) + 360) % 360;
}

function localHaversineMeters(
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
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

/** Initial great-circle bearing from from to to, 0-360 clockwise from north. */
export function bearingDegrees(
  from: { lat: number; lon: number },
  to: { lat: number; lon: number },
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const toDeg = (rad: number) => (rad * 180) / Math.PI;
  const lat1 = toRad(from.lat);
  const lat2 = toRad(to.lat);
  const dLon = toRad(to.lon - from.lon);
  const y = Math.sin(dLon) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
  return normalizeBearing(toDeg(Math.atan2(y, x)));
}

/** Simplified 8-sector direction arrow for notification text. */
export function directionArrow(bearing: number): string {
  const index = Math.round(normalizeBearing(bearing) / 45) % ARROWS.length;
  return ARROWS[index];
}

export function navigationStatus(
  fix: { lat: number; lon: number },
  target: { lat: number; lon: number },
  headingDeg = 0,
): NavigationStatus {
  const bearingDeg = bearingDegrees(fix, target);
  const relativeDeg = normalizeBearing(bearingDeg - headingDeg);
  return {
    distanceM: localHaversineMeters(fix, target),
    bearingDeg,
    relativeDeg,
    arrow: directionArrow(relativeDeg),
  };
}

/** Android geo: URI that hands coordinates to the user's map/navigation app. */
export function buildGeoNavigationUrl(
  lat: number,
  lon: number,
  name?: string,
): string {
  const coord = `${lat.toFixed(6)},${lon.toFixed(6)}`;
  const cleanName = name?.trim();
  if (!cleanName) return `geo:${coord}?q=${coord}`;
  const label = encodeURIComponent(cleanName).replace(
    /[()]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `geo:${coord}?q=${coord}(${label})`;
}

/** Apple Maps destination link for external navigation on iOS. */
export function buildAppleMapsNavigationUrl(
  lat: number,
  lon: number,
  name?: string,
): string {
  const coord = `${lat.toFixed(6)},${lon.toFixed(6)}`;
  const cleanName = name?.trim();
  const label = cleanName ? `&q=${encodeURIComponent(cleanName)}` : "";
  return `https://maps.apple.com/?daddr=${coord}${label}`;
}

/** Web-map fallback when no Android app handles the geo: URI. */
export function buildMapyNavigationUrl(
  lat: number,
  lon: number,
  name?: string,
): string {
  const cleanName = name?.trim();
  const q = cleanName ? encodeURIComponent(cleanName) : `${lat},${lon}`;
  return `https://mapy.cz/turisticka?ds=1&x=${lon}&y=${lat}&z=16&q=${q}`;
}

export function navigationNotificationText(
  targetName: string,
  status: NavigationStatus | null,
  units: Units,
  labels: { locating: string; azimuth: (deg: number) => string },
): { title: string; body: string } {
  if (!status) {
    return { title: targetName, body: labels.locating };
  }
  return {
    title: `${status.arrow} ${formatDistance(status.distanceM, units)} - ${targetName}`,
    body: labels.azimuth(Math.round(status.relativeDeg) % 360),
  };
}
