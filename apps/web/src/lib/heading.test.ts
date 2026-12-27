import { describe, expect, it } from "vitest";
import {
  createHeadingSmoother,
  normalizeHeading,
  shortestHeadingDelta,
  userPointerRotation,
} from "./heading";

describe("web heading helpers", () => {
  it("normalizes headings into 0-360", () => {
    expect(normalizeHeading(-10)).toBe(350);
    expect(normalizeHeading(370)).toBe(10);
    expect(normalizeHeading(360)).toBe(0);
    expect(normalizeHeading(Number.NaN)).toBe(0);
  });

  it("uses the shortest wrap-around delta", () => {
    expect(shortestHeadingDelta(350, 10)).toBe(20);
    expect(shortestHeadingDelta(10, 350)).toBe(-20);
    expect(shortestHeadingDelta(0, 180)).toBe(180);
  });

  it("smooths noise and turns quickly on a large heading change", () => {
    const smoother = createHeadingSmoother();
    expect(smoother.push(90, 0)).toBe(90);
    const small = smoother.push(92, 100);
    expect(small).toBeGreaterThan(90);
    expect(small).toBeLessThan(92);
    const turned = smoother.push(180, 200);
    expect(turned).toBeGreaterThan(90);
    expect(turned).toBeLessThan(180);
  });

  it("rotates the user pointer up in rotate mode and by heading on north-up", () => {
    expect(userPointerRotation(90, false)).toBe(90);
    expect(userPointerRotation(450, false)).toBe(90);
    expect(userPointerRotation(90, true)).toBe(0);
    expect(userPointerRotation(null, true)).toBeNull();
  });

  it("resets the filter", () => {
    const smoother = createHeadingSmoother();
    smoother.push(10, 0);
    smoother.push(20, 100);
    smoother.reset();
    expect(smoother.push(200, 200)).toBe(200);
  });
});
