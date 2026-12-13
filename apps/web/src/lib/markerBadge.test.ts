import { describe, expect, it } from "vitest";
import { markerBadge } from "./markerBadge";

describe("markerBadge", () => {
  it("returns brand badges for known categories", () => {
    expect(markerBadge("soutok", "#1e40af").html).toContain("<svg");
    expect(markerBadge("pramen", "#1e40af").html).toContain("<svg");
  });
  it("returns a generic fallback for unknown categories", () => {
    const badge = markerBadge("rozhledna", "#0f766e");
    expect(badge.html).toContain("R");
    expect(badge.className).toContain("generic");
    expect(badge.background).toBe("#0f766e");
  });
  it("escapes the generic letter and handles an empty slug", () => {
    const escaped = markerBadge("<script>", "#334155");
    expect(escaped.html).not.toContain("<script>");
    const empty = markerBadge("", "#334155");
    expect(empty.html.length).toBeGreaterThan(0);
  });
});
