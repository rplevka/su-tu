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
  it("starts unlocked and locks rotation from the top-right compass", () => {
    expect(mapPage).toContain("const [rotationLocked, setRotationLocked] = useState(false)");
    expect(mapPage).toContain("resumeHeadingUpRef");
    expect(mapPage).toContain("handleRotationLockToggle");
    expect(mapPage).toContain("if (!rotationLocked) {");
    expect(mapPage).toContain("resumeHeadingUpRef.current = rotateMap;");
    expect(mapPage).toContain("setRotateMap(false);");
    expect(mapPage).toContain("setRotationLocked(true);");
    expect(mapPage).toContain("rotationLocked={rotationLocked}");
    expect(mapPage).toContain("onCompassToggle={handleRotationLockToggle}");
    expect(mapPage).toContain('t("map.lockRotation")');
    expect(mapPage).toContain('t("map.unlockRotation")');
  });

  it("unlocks rotation and restores heading-up only when it was active", () => {
    expect(mapPage).toContain("if (resumeHeadingUpRef.current) {");
    expect(mapPage).toContain("resumeHeadingUpRef.current = false;");
    expect(mapPage).toContain("setRotateMap(true);");
    expect(mapPage).toContain("void requestPermission();");
    expect(mapPage).toContain("if (rotationLocked) {");
  });

  it("snaps north, disables rotation gestures, and keeps zoom enabled while locked", () => {
    expect(mapView).toContain("rotationLocked = false");
    expect(mapView).toContain("map.setBearing(0);");
    expect(mapView).toContain("map.dragRotate.disable();");
    expect(mapView).toContain("map.touchZoomRotate.disableRotation();");
    expect(mapView).toContain("map.dragRotate.enable();");
    expect(mapView).toContain("map.touchZoomRotate.enableRotation();");
    expect(mapView).not.toContain("map.touchZoomRotate.disable();\n    }\n    map.dragRotate");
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
    expect(mapView).toContain("rotationLocked");
    expect(mapView).toContain("compassLabel");
    expect(mapView).toContain('button.setAttribute("aria-label", compassLabel)');
    for (const src of [cs, en]) {
      expect(src).toContain('"map.lockRotation"');
      expect(src).toContain('"map.unlockRotation"');
    }
  });
});
