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
const cs = fs.readFileSync(
  path.join(webRoot, "..", "..", "packages", "shared", "src", "i18n", "cs.ts"),
  "utf8",
);
const en = fs.readFileSync(
  path.join(webRoot, "..", "..", "packages", "shared", "src", "i18n", "en.ts"),
  "utf8",
);

describe("web compass rotation lock", () => {
  it("uses the pure rotation state machine for compass and bottom-right controls", () => {
    expect(mapPage).toContain("useState<RotationLockState>");
    expect(mapPage).toContain("toggleRotationLock");
    expect(mapPage).toContain("toggleHeadingUp");
    expect(mapPage).toContain("needsHeadingPermission");
    expect(mapPage).toContain("setRotation(next)");
    expect(mapPage).toContain("rotationLocked={rotation.rotationLocked}");
    expect(mapPage).toContain("rotateMap={rotation.rotateMap}");
    expect(mapPage).toContain("onCompassToggle={handleRotationLockToggle}");
    expect(mapPage).toContain('t("map.lockRotation")');
    expect(mapPage).toContain('t("map.unlockRotation")');
  });

  it("snaps north but does not reset manual rotation on heading updates", () => {
    expect(mapView).toContain("if (!rotateMap || rotationLocked) map.setBearing(0);");
    expect(mapView).toContain("}, [rotateMap, rotationLocked, styleReady]);");
    expect(mapView).toContain("if (!rotateMap || rotationLocked) return;");
    expect(mapView).toContain("map.setBearing(heading);");
    expect(mapView).toContain("}, [heading, rotateMap, rotationLocked, styleReady]);");
  });

  it("snaps north, disables rotation gestures, and keeps zoom enabled while locked", () => {
    expect(mapView).toContain("rotationLocked = false");
    expect(mapView).toContain("map.setBearing(0);");
    expect(mapView).toContain("map.dragRotate.disable();");
    expect(mapView).toContain("map.touchZoomRotate.disableRotation();");
    expect(mapView).toContain("map.dragRotate.enable();");
    expect(mapView).toContain("map.touchZoomRotate.enableRotation();");
  });

  it("pauses heading-up rotation and pointer rotation while locked", () => {
    expect(mapView).toContain("rotateMap && !rotationLocked");
    expect(mapView).toContain("userPointerRotation(heading, rotateMap && !rotationLocked)");
    expect(mapView).toContain("rotationLockedRef");
    expect(mapView).toContain("if (rotationLockedRef.current) map.touchZoomRotate.disableRotation();");
    expect(mapView).toContain("if (rotationLockedRef.current) map.dragRotate.disable();");
  });

  it("shows locked compass state and localized labels", () => {
    expect(mapView).toContain('button.setAttribute("aria-pressed", rotationLocked ? "true" : "false")');
    expect(mapView).toContain("compassLabel");
    expect(mapView).toContain('button.setAttribute("aria-label", compassLabel)');
    for (const src of [cs, en]) {
      expect(src).toContain('"map.lockRotation"');
      expect(src).toContain('"map.unlockRotation"');
    }
  });
});
