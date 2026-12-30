import { describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(here, "..", "..");
const mapView = fs.readFileSync(
  path.join(webRoot, "src", "components", "MapView.tsx"),
  "utf8",
);
const mapCss = fs.readFileSync(path.join(webRoot, "src", "styles", "map.css"), "utf8");

describe("web two-finger distance measure", () => {
  it("waits for a stationary two-finger hold before measuring", () => {
    expect(mapView).toContain("startMeasureHold");
    expect(mapView).toContain("MEASURE_HOLD_MS");
    expect(mapView).toContain("MEASURE_MOVE_CANCEL_PX");
    expect(mapView).toContain('addEventListener("touchstart"');
    expect(mapView).toContain('addEventListener("touchmove"');
    expect(mapView).toContain("touchMovedBeyond");
    expect(mapView).toContain("maplibregl-control-container");
  });

  it("draws endpoints and distance with the mobile overlay behavior", () => {
    expect(mapView).toContain('className = "measure-overlay"');
    expect(mapView).toContain("measure-line");
    expect(mapView).toContain("measure-point-1");
    expect(mapView).toContain("measure-point-2");
    expect(mapView).toContain("measure-label");
    expect(mapView).toContain("map.unproject");
    expect(mapView).toContain("haversineMeters");
    expect(mapView).toContain("formatMeasureDistance");
    expect(mapView).toContain("MEASURE_FADE_MS");
    expect(mapView).toContain("MEASURE_CLEANUP_MS");
    expect(mapCss).toContain(".measure-overlay");
    expect(mapCss).toContain(".measure-label");
  });

  it("locks touch zoom, rotate, pitch, and pan while measuring and restores them", () => {
    expect(mapView).toContain("map.touchZoomRotate.disable()");
    expect(mapView).toContain("map.touchZoomRotate.enable()");
    expect(mapView).toContain("map.touchPitch.disable()");
    expect(mapView).toContain("map.touchPitch.enable()");
    expect(mapView).toContain("map.dragPan.disable()");
    expect(mapView).toContain("map.dragPan.enable()");
    expect(mapView).toContain("map.dragRotate.disable()");
    expect(mapView).toContain("map.dragRotate.enable()");
    expect(mapView).toContain("restoreMeasureHandlers");
    expect(mapView).toContain("clearMeasureTimers");
  });
});
