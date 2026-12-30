import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(here, "..", "..");
const mapPage = fs.readFileSync(path.join(webRoot, "src", "routes", "MapPage.tsx"), "utf8");
const mapCss = fs.readFileSync(path.join(webRoot, "src", "styles", "map.css"), "utf8");

describe("web map load error stability", () => {
  it("keeps the map error pill visible while a new viewport query is loading", () => {
    expect(mapPage).toContain("stickyPoiError");
    expect(mapPage).toContain("setStickyPoiError(error)");
    expect(mapPage).toContain("!isFetching && poisData");
    expect(mapPage).toContain("setStickyPoiError(null)");
    expect(mapPage).toContain("stickyPoiError &&");
    expect(mapPage).toContain('data-testid="map-error"');
    expect(mapPage).toContain("userMessage(stickyPoiError, t, \"map.loadFailed\")");
    expect(mapPage).not.toContain("{error && (");
  });

  it("keeps status pills in a fixed overlay that cannot resize the map", () => {
    const pillsRule = mapCss.match(/\.map-pills\s*\{[^}]*\}/)?.[0] ?? "";
    expect(pillsRule).toContain("position: fixed");
    expect(pillsRule).toContain("pointer-events: none");
    expect(pillsRule).not.toContain("height:");
  });
});
