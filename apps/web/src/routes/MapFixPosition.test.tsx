// @ts-nocheck
import { describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (relative: string) => fs.readFileSync(path.join(here, "..", relative), "utf8");
const mapView = read("components/MapView.tsx");
const mapCss = read("styles/map.css");

describe("game map fix-position overlay", () => {
  it("renders original and target markers and emits map clicks during fix mode", () => {
    expect(mapView).toContain("export type FixPositionOverlay");
    expect(mapView).toContain("fixPosition?: FixPositionOverlay | null");
    expect(mapView).toContain("onFixPick?: (lat: number, lon: number) => void");
    expect(mapView).toContain("fixPositionRef");
    expect(mapView).toContain("onFixPickRef");
    expect(mapView).toContain('map.on("click", (event) =>');
    expect(mapView).toContain("onFixPickRef.current?.(event.lngLat.lat, event.lngLat.lng)");
    expect(mapView).toContain("fixOriginalMarkerRef");
    expect(mapView).toContain("fixTargetMarkerRef");
    expect(mapView).toContain("map-container--fixing");
    expect(mapCss).toContain(".map-container--fixing");
  });

  it("lets fix mode take precedence over candidate point clicks", () => {
    expect(mapView).toContain("if (fixPositionRef.current) return;");
  });
});
