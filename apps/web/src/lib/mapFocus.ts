export type MapRect = {
  top: number;
  bottom: number;
  height: number;
};

/**
 * MapLibre bottom padding needed to center a focused POI in the part of the
 * map not covered by the bottom sheet. Keeps at least 120 px of map visible.
 */
export function unobstructedBottomPadding(
  mapRect: MapRect,
  sheetRect: MapRect | null,
): number {
  if (!sheetRect || sheetRect.height <= 0) return 0;
  if (sheetRect.bottom <= mapRect.top || sheetRect.top >= mapRect.bottom) return 0;
  const overlap = Math.max(0, mapRect.bottom - sheetRect.top);
  const maxPadding = Math.max(0, mapRect.height - 120);
  return Math.min(overlap, maxPadding);
}
