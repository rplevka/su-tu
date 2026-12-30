import { describe, expect, it } from "vitest";
import { moveTipIndex, tipCounter } from "@su-tu/shared";

describe("tips carousel helpers", () => {
  it("moves between tips and clamps at boundaries", () => {
    expect(moveTipIndex(0, 1, 5)).toBe(1);
    expect(moveTipIndex(2, -1, 5)).toBe(1);
    expect(moveTipIndex(0, -1, 5)).toBe(0);
    expect(moveTipIndex(4, 1, 5)).toBe(4);
    expect(moveTipIndex(99, 1, 5)).toBe(4);
    expect(moveTipIndex(-3, 1, 5)).toBe(1);
    expect(moveTipIndex(0, 1)).toBe(1);
  });

  it("formats numbered progress with valid bounds", () => {
    expect(tipCounter(0, 5)).toBe("1/5");
    expect(tipCounter(2, 5)).toBe("3/5");
    expect(tipCounter(4, 5)).toBe("5/5");
    expect(tipCounter(-2, 5)).toBe("1/5");
    expect(tipCounter(20, 5)).toBe("5/5");
    expect(tipCounter(0)).toBe("1/5");
  });
});
