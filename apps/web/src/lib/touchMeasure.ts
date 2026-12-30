export const MEASURE_HOLD_MS = 280;
export const MEASURE_MOVE_CANCEL_PX = 12;
export const MEASURE_FADE_MS = 3000;
export const MEASURE_CLEANUP_MS = 550;

export type MeasureTouchPoint = {
  x: number;
  y: number;
};

function trimZero(value: string): string {
  return value.replace(/\.0$/, "");
}

/** Format a measured distance in metric units, matching mobile formatting. */
export function formatMeasureDistance(meters: number): string {
  if (!Number.isFinite(meters) || meters < 0) return "";
  if (meters < 1000) return `${Math.round(meters)} m`;
  const km = meters / 1000;
  const digits = km < 10 ? 1 : 0;
  return `${trimZero(km.toFixed(digits))} km`;
}

/** True when either touch moved farther than the cancellation threshold. */
export function touchMovedBeyond(
  start1: MeasureTouchPoint,
  start2: MeasureTouchPoint,
  current1: MeasureTouchPoint,
  current2: MeasureTouchPoint,
  threshold = MEASURE_MOVE_CANCEL_PX,
): boolean {
  const moved1 = Math.hypot(current1.x - start1.x, current1.y - start1.y);
  const moved2 = Math.hypot(current2.x - start2.x, current2.y - start2.y);
  return moved1 > threshold || moved2 > threshold;
}
