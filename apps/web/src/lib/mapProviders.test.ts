import { describe, it, expect, vi, afterEach } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import {
  providerRegistry,
  listProviders,
  getProvider,
  getActiveProvider,
  buildRasterStyle,
  resolveMapStyle,
  OSM_TILE_TEMPLATE,
  OSM_ATTRIBUTION,
  type MapProvider,
} from "./mapProviders";

const here = path.dirname(fileURLToPath(import.meta.url));
const srcDir = path.join(here, "..");
const mapViewPath = path.join(srcDir, "components", "MapView.tsx");
const mapPagePath = path.join(srcDir, "routes", "MapPage.tsx");

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("map provider registry (mapProviders.ts)", () => {
  it("ships only osm", () => {
    expect(Object.keys(providerRegistry).sort()).toEqual(["osm"]);
    expect(listProviders()).toHaveLength(1);
    expect(listProviders()[0].id).toBe("osm");
  });

  it("osm uses the expected template, tile size and attribution", () => {
    const osm = getProvider("osm");
    expect(osm.id).toBe("osm");
    expect(osm.tileTemplate).toBe("https://tile.openstreetmap.org/{z}/{x}/{y}.png");
    expect(osm.tileTemplate).toBe(OSM_TILE_TEMPLATE);
    expect(osm.tileSize).toBe(256);
    expect(osm.attribution).toBe("© OpenStreetMap contributors");
    expect(osm.attribution).toBe(OSM_ATTRIBUTION);
    expect(typeof osm.label).toBe("string");
    expect(osm.label.length).toBeGreaterThan(0);
    expect(typeof osm.buildStyle).toBe("function");
  });

  it("MapProvider shape exposes id, label, attribution, tile template, tile size and style builder", () => {
    const osm = getProvider("osm");
    for (const key of ["id", "label", "attribution", "tileTemplate", "tileSize", "buildStyle"] as const) {
      expect(osm).toHaveProperty(key);
    }
    const style = osm.buildStyle();
    expect((style as unknown as { version: number }).version).toBe(8);
  });

  it("unknown provider ids resolve to osm", () => {
    expect(getProvider("unknown").id).toBe("osm");
    expect(getProvider("does-not-exist").id).toBe("osm");
    expect(getProvider(undefined).id).toBe("osm");
    expect(getProvider(null).id).toBe("osm");
    expect(getProvider("").id).toBe("osm");
    expect(getActiveProvider("bogus-id").id).toBe("osm");
  });

  it("buildRasterStyle produces a MapLibre v8 raster style from a registry entry", () => {
    const osm = getProvider("osm");
    const style = buildRasterStyle(osm) as unknown as {
      version: number;
      sources: Record<string, { type: string; tiles: string[]; tileSize: number; attribution: string }>;
      layers: Array<{ id: string; type: string; source: string }>;
    };
    expect(style.version).toBe(8);
    expect(style.sources.osm.type).toBe("raster");
    expect(style.sources.osm.tiles).toEqual(["https://tile.openstreetmap.org/{z}/{x}/{y}.png"]);
    expect(style.sources.osm.tileSize).toBe(256);
    expect(style.sources.osm.attribution).toBe("© OpenStreetMap contributors");
    expect(style.layers).toHaveLength(1);
    expect(style.layers[0].type).toBe("raster");
  });

  it("a test-only second registry entry flows through buildRasterStyle plus attribution with no component changes", () => {
    const second: MapProvider = {
      id: "test-second",
      label: "Test Second",
      attribution: "© Test Second contributors",
      tileTemplate: "https://example.com/{z}/{x}/{y}.png",
      tileSize: 512,
      buildStyle: () => buildRasterStyle(second),
    };
    const style = buildRasterStyle(second) as unknown as {
      version: number;
      sources: Record<string, { type: string; tiles: string[]; tileSize: number; attribution: string }>;
      layers: Array<{ id: string; type: string; source: string }>;
    };
    expect(style.version).toBe(8);
    expect(style.sources["test-second"].tiles).toEqual(["https://example.com/{z}/{x}/{y}.png"]);
    expect(style.sources["test-second"].tileSize).toBe(512);
    expect(style.sources["test-second"].attribution).toBe("© Test Second contributors");
    expect(second.buildStyle()).toEqual(style);

    // Call sites must be generic: components resolve via registry helpers,
    // never hardcode a tile template, so a new entry needs no component edits.
    const mapViewSrc = fs.readFileSync(mapViewPath, "utf8");
    const mapPageSrc = fs.readFileSync(mapPagePath, "utf8");
    expect(mapViewSrc).toMatch(/resolveMapStyle|buildRasterStyle|getProvider|getActiveProvider/);
    expect(mapViewSrc).not.toContain("tile.openstreetmap.org");
    expect(mapViewSrc).not.toContain("example.com");
    expect(mapPageSrc).toMatch(/getActiveProvider|getActiveAttribution|getProvider/);
    expect(mapPageSrc).toContain(".attribution");
    expect(mapPageSrc).not.toContain("tile.openstreetmap.org/{z}");
  });

  it("env override takes precedence when set", () => {
    const custom = "https://example.com/custom-style.json";
    // Explicit override wins untouched.
    expect(resolveMapStyle(custom)).toBe(custom);
    // Blank override falls back to the registry raster style.
    const fallback = resolveMapStyle("") as unknown as { version: number };
    expect(typeof fallback).toBe("object");
    expect(fallback.version).toBe(8);
    const blankFallback = resolveMapStyle("   ") as unknown as { version: number };
    expect(blankFallback.version).toBe(8);

    // Env-provided override also wins when no explicit arg is given.
    vi.stubEnv("VITE_MAP_STYLE", custom);
    expect(resolveMapStyle()).toBe(custom);
    vi.stubEnv("VITE_MAP_STYLE", "");
    const envFallback = resolveMapStyle() as unknown as { version: number };
    expect(envFallback.version).toBe(8);
  });

  it("MapView passes VITE_MAP_STYLE through untouched when set", () => {
    const mapViewSrc = fs.readFileSync(mapViewPath, "utf8");
    expect(mapViewSrc).toContain("VITE_MAP_STYLE");
    expect(mapViewSrc).toMatch(/resolveMapStyle|buildRasterStyle/);
  });

  it("MapPage renders the active provider attribution with test id", () => {
    const mapPageSrc = fs.readFileSync(mapPagePath, "utf8");
    expect(mapPageSrc).toContain("tiles-attribution");
    expect(mapPageSrc).toMatch(/activeProvider\.attribution|getActiveAttribution|getActiveProvider/);
    const bannedFragment = ["demo", "tile"].join("");
    expect(mapPageSrc.toLowerCase()).not.toContain(bannedFragment);
  });

  it("no demo tile URL remains in src", () => {
    // Build banned strings dynamically so this test file itself does not
    // contain the banned literal and trip a repo-wide grep.
    const bannedHost = ["demo", "tiles", ".maplibre.org"].join("");
    const bannedWord = ["demo", "tiles"].join("");
    const files = walk(srcDir);
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      if (file.endsWith(".test.ts") || file.endsWith(".test.tsx")) continue;
      const content = fs.readFileSync(file, "utf8");
      expect(content, file).not.toContain(bannedHost);
      expect(content.toLowerCase(), file).not.toContain(bannedWord);
    }
  });
});
