import { describe, expect, it } from "vitest";
import { unobstructedBottomPadding } from "./mapFocus";

const map800 = { top: 0, bottom: 800, height: 800 };

describe("unobstructedBottomPadding", () => {
  it("returns zero without an overlapping sheet", () => {
    expect(unobstructedBottomPadding(map800, null)).toBe(0);
    expect(unobstructedBottomPadding(map800, { top: 0, bottom: 0, height: 0 })).toBe(0);
    expect(unobstructedBottomPadding(map800, { top: 800, bottom: 900, height: 100 })).toBe(0);
  });

  it("matches the bottom overlap for a peek sheet", () => {
    expect(
      unobstructedBottomPadding(map800, { top: 500, bottom: 800, height: 300 }),
    ).toBe(300);
  });

  it("keeps at least 120 px of map visible for a tall sheet", () => {
    expect(
      unobstructedBottomPadding(map800, { top: 40, bottom: 800, height: 760 }),
    ).toBe(680);
  });
});
