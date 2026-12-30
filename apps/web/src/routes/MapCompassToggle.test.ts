import { describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(here, "..", "..");
const mapPage = fs.readFileSync(path.join(webRoot, "src", "routes", "MapPage.tsx"), "utf8");
const mapView = fs.readFileSync(
  path.join(webRoot, "src", "components", "MapView.tsx"),
  "utf8",
);
const mapCss = fs.readFileSync(path.join(webRoot, "src", "styles", "map.css"), "utf8");

describe("web MapLibre compass toggle", () => {
  it("routes the top-right compass click through the shared rotate state", () => {
    expect(mapPage).toContain("onCompassToggle={handleRotationLockToggle}");
    expect(mapView).toContain("onCompassToggle");
    expect(mapView).toContain("onCompassToggleRef");
  });

  it("intercepts the native compass click before MapLibre resets bearing", () => {
    expect(mapView).toContain('".maplibregl-ctrl-compass"');
    expect(mapView).toContain("handleCompassClick");
    expect(mapView).toContain('addEventListener("click", handleCompassClick, true)');
    expect(mapView).toContain('removeEventListener("click", handleCompassClick, true)');
    expect(mapView).toContain("event.preventDefault()");
    expect(mapView).toContain("event.stopImmediatePropagation()");
  });

  it("blocks native compass drag handlers before they can rotate outside state", () => {
    expect(mapView).toContain("handleCompassPointerDown");
    expect(mapView).toContain('addEventListener("mousedown", handleCompassPointerDown, true)');
    expect(mapView).toContain('addEventListener("touchstart", handleCompassPointerDown, true)');
    expect(mapView).toContain('removeEventListener("mousedown", handleCompassPointerDown, true)');
    expect(mapView).toContain('removeEventListener("touchstart", handleCompassPointerDown, true)');
  });

  it("keeps the native compass button visually synced to rotate state", () => {
    expect(mapView).toContain(
      'button.setAttribute("aria-pressed", rotationLocked ? "true" : "false")',
    );
    expect(mapView).toContain("maplibregl-ctrl-compass--active");
    expect(mapCss).toContain(".maplibregl-ctrl-group button.maplibregl-ctrl-compass--active");
  });
});
