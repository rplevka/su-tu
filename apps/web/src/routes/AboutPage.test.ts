import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = path.dirname(fileURLToPath(import.meta.url));
const src = fs.readFileSync(path.join(here, "AboutPage.tsx"), "utf8");
const baseCss = fs.readFileSync(path.join(here, "..", "styles", "base.css"), "utf8");

describe("About page", () => {
  it("has brand, attribution, and back link", () => {
    expect(src).toContain("about-page");
    expect(src).toContain("SOUTOK_LOGO_SVG");
    expect(src).toContain("tilesCredit");
    expect(src).toContain("nav.backToMap");
  });

  it("scales page padding at tablet and desktop breakpoints", () => {
    expect(baseCss).toContain("@media (min-width: 641px)");
    expect(baseCss).toContain("@media (min-width: 1025px)");
    expect(baseCss).toContain(
      "calc(var(--safe-top, 0px) + 24px) 24px calc(var(--safe-bottom, 0px) + 32px)",
    );
    expect(baseCss).toContain("padding: 20px;");
  });

  it("hides the language label on narrow phones", () => {
    expect(baseCss).toContain("@media (max-width: 640px)");
    expect(baseCss).toContain(".about-topbar .lang-toggle__label");
  });
});
