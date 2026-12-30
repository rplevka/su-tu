import { describe, expect, it } from "vitest";
import {
  MEASURE_CLEANUP_MS,
  MEASURE_FADE_MS,
  MEASURE_HOLD_MS,
  MEASURE_MOVE_CANCEL_PX,
  formatMeasureDistance,
  touchMovedBeyond,
} from "./touchMeasure";

describe("web touch measure helpers", () => {
  it("formats meter and kilometer distances without trailing zero", () => {
    expect(formatMeasureDistance(Number.NaN)).toBe("");
    expect(formatMeasureDistance(-1)).toBe("");
    expect(formatMeasureDistance(0)).toBe("0 m");
    expect(formatMeasureDistance(42.4)).toBe("42 m");
    expect(formatMeasureDistance(999.4)).toBe("999 m");
    expect(formatMeasureDistance(1000)).toBe("1 km");
    expect(formatMeasureDistance(1234)).toBe("1.2 km");
    expect(formatMeasureDistance(9949)).toBe("9.9 km");
    expect(formatMeasureDistance(10000)).toBe("10 km");
  });

  it("cancels a pending hold when either touch moves past the threshold", () => {
    const a = { x: 10, y: 10 };
    const b = { x: 100, y: 10 };
    expect(touchMovedBeyond(a, b, { x: 20, y: 10 }, { x: 110, y: 10 })).toBe(false);
    expect(touchMovedBeyond(a, b, { x: 23, y: 10 }, { x: 100, y: 10 })).toBe(true);
    expect(touchMovedBeyond(a, b, { x: 10, y: 10 }, { x: 100, y: 25 })).toBe(true);
  });

  it("uses the same hold and fade timings as mobile", () => {
    expect(MEASURE_HOLD_MS).toBe(280);
    expect(MEASURE_MOVE_CANCEL_PX).toBe(12);
    expect(MEASURE_FADE_MS).toBe(3000);
    expect(MEASURE_CLEANUP_MS).toBe(550);
  });
});
