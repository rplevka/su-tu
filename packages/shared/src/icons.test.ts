import { describe, expect, it } from "vitest";
import { ICON_NAMES, ICON_PATHS } from "./icons";

describe("shared icons", () => {
  it("has a path for every icon name", () => {
    expect(ICON_NAMES.length).toBeGreaterThan(10);
    for (const name of ICON_NAMES) {
      expect(ICON_PATHS[name].length).toBeGreaterThan(10);
    }
  });
  it("includes the controls used by the map shell", () => {
    for (const name of ["funnel", "gear", "search", "locate", "list", "user", "arrow-left", "close"]) {
      expect(ICON_NAMES).toContain(name as never);
    }
  });
  it("includes the controls used by the profile screen", () => {
    for (const name of ["edit", "camera", "trash", "logout", "export", "arrow-left"]) {
      expect(ICON_NAMES).toContain(name as never);
    }
  });
});
