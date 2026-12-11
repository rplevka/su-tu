import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = path.dirname(fileURLToPath(import.meta.url));
const src = fs.readFileSync(path.join(here, "AboutPage.tsx"), "utf8");

describe("About page", () => {
  it("has brand, attribution, and back link", () => {
    expect(src).toContain("about-page");
    expect(src).toContain("SOUTOK_LOGO_SVG");
    expect(src).toContain("tilesCredit");
    expect(src).toContain("nav.backToMap");
  });
});
