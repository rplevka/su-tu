/**
 * Sheet detent helpers (2026-12-11 web and Android UI port).
 * A sheet snaps between a short "peek" state and a full "tall" state.
 */
export type SheetDetent = "peek" | "tall";

/** Vertical drag distance in pixels that triggers a detent change. */
export const SHEET_DETENT_THRESHOLD = 80;

/**
 * Resolve the next detent after a vertical drag.
 * Positive deltaY expands the sheet, negative deltaY collapses it.
 */
export function nextSheetDetent(
  current: SheetDetent,
  deltaY: number,
): SheetDetent {
  if (deltaY >= SHEET_DETENT_THRESHOLD) return "tall";
  if (deltaY <= -SHEET_DETENT_THRESHOLD) return "peek";
  return current;
}
