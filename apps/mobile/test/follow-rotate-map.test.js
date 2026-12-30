import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const mobileRoot = path.resolve(here, "..");
const mapPath = path.join(mobileRoot, "src", "screens", "MapScreen.tsx");
const csPath = path.join(mobileRoot, "..", "..", "packages", "shared", "src", "i18n", "cs.ts");
const enPath = path.join(mobileRoot, "..", "..", "packages", "shared", "src", "i18n", "en.ts");

const map = fs.readFileSync(mapPath, "utf8");
const cs = fs.readFileSync(csPath, "utf8");
const en = fs.readFileSync(enPath, "utf8");

describe("mobile follow-location toggle", () => {
  it("keeps the locate button pressed while follow mode is active", () => {
    assert.ok(map.includes("const [following, setFollowing] = useState(false)"));
    assert.ok(
      map.includes("accessibilityState={{ busy: locating, selected: following }}"),
      "locate button must expose its pressed state",
    );
    assert.ok(map.includes("following && styles.locateButtonActive"), "missing active style");
    assert.ok(map.includes("locateButtonActive"), "missing locateButtonActive style");
    assert.ok(map.includes("following && styles.locateRingActive"), "missing active ring");
    assert.ok(map.includes("following && styles.locateDotActive"), "missing active dot");
  });

  it("toggles follow off on a second click without restarting the watch", () => {
    const start = map.indexOf("const handleLocatePress = () => {");
    assert.ok(start >= 0, "missing handleLocatePress");
    const end = map.indexOf("const handleRotatePress", start);
    assert.ok(end > start, "missing rotate handler after locate handler");
    const handler = map.slice(start, end);
    const offBranch = handler.indexOf("if (following)");
    const onLocate = handler.indexOf("onLocate()");
    assert.ok(offBranch >= 0, "missing active follow branch");
    assert.ok(handler.slice(offBranch, onLocate).includes("return;"), "follow-off must not call onLocate");
    assert.ok(onLocate > offBranch, "onLocate must only run when enabling follow");
  });

  it("pans to every new fix while following and preserves zoom", () => {
    assert.ok(map.includes("sendMap(leafletFollowScript(userLocation.lat, userLocation.lon))"));
    assert.ok(map.includes("lastFollowed.current"), "missing duplicate-fix guard");
    assert.ok(
      map.includes("Math.abs(previous.lat - userLocation.lat) < 1e-7"),
      "unchanged fixes must not re-pan the map",
    );
    assert.ok(
      map.includes("}, [mapReady, following, userLocation]);"),
      "follow must react to each location update",
    );
  });

  it("throttles follow region refreshes and heading rerenders", () => {
    assert.ok(map.includes("export const FOLLOW_REGION_THROTTLE_MS = 2000;"));
    assert.ok(map.includes("export const HEADING_UI_INTERVAL_MS = 250;"));
    assert.ok(map.includes("now - lastFollowRegionAt.current < FOLLOW_REGION_THROTTLE_MS"));
    assert.ok(map.includes("now - lastUpdate < HEADING_UI_INTERVAL_MS"));
  });

  it("releases follow mode on drags and POI selection", () => {
    assert.ok(map.includes('if (message.type === "usermove")'));
    assert.ok(map.includes("setFollowing(false);\n      centerOnFix.current = false;\n      return;"));
    assert.ok(map.includes("if (selectedId == null) return;\n    setFollowing(false);"));
    assert.ok(map.includes("if (!locationError) return;\n    setFollowing(false);"));
  });
});

describe("mobile rotate-map toggle", () => {
  it("renders a rotate-map button with selected state and azimuth badge", () => {
    assert.ok(map.includes('testID="rotate-map-button"'));
    assert.ok(map.includes('testID="azimuth-badge"'));
    assert.ok(map.includes('accessibilityLabel={t("map.rotateMap")}'));
    assert.ok(map.includes("accessibilityState={{ selected: rotateMap }}"));
    assert.ok(map.includes("rotateMap && styles.rotateMapButtonActive"));
    assert.ok(map.includes('t("map.azimuth", { deg: azimuth == null ? "--" : azimuth })'));
    assert.ok(map.includes("{!rotateMap && ("), "azimuth badge must show in azimuth mode");
  });

  it("toggles between compass rotation and north-up azimuth display", () => {
    assert.ok(map.includes("const [rotation, setRotation] = useState<RotationLockState>(INITIAL_ROTATION_STATE)"));
    assert.ok(map.includes("const { rotationLocked, rotateMap } = rotation;"));
    assert.ok(map.includes("const next = toggleHeadingUp(rotation);"));
    assert.ok(map.includes("setRotation(next);"));
    assert.ok(map.includes("leafletCompassModeScript(rotateMap)"));
    assert.ok(map.includes("leafletCompassHeadingScript(heading)"));
    assert.ok(map.includes("if (!Number.isFinite(raw) || raw < 0) return;"));
    assert.ok(
      map.includes("createHeadingSmoother()"),
      "compass input must pass through the heading smoother",
    );
    assert.ok(
      map.includes("setHeading(smoother.push(raw, now))"),
      "smoothed heading must feed map rotation and azimuth display",
    );
    assert.ok(
      map.includes("const azimuth =\n    heading == null ? null : ((Math.round(heading) % 360) + 360) % 360;"),
      "azimuth must normalize to 0-359",
    );
  });

  it("defines rotate and azimuth copy in both locales", () => {
    for (const [name, src] of [
      ["cs", cs],
      ["en", en],
    ]) {
      assert.ok(src.includes('"map.rotateMap"'), `missing map.rotateMap in ${name}`);
      assert.ok(src.includes('"map.azimuth"'), `missing map.azimuth in ${name}`);
      assert.ok(src.includes('"map.lockRotation"'), `missing map.lockRotation in ${name}`);
      assert.ok(src.includes('"map.unlockRotation"'), `missing map.unlockRotation in ${name}`);
    }
  });
});

describe("mobile rotation lock parity", () => {
  const leaflet = fs.readFileSync(path.join(mobileRoot, "src", "lib", "leafletMap.ts"), "utf8");

  it("uses the shared rotation lock state machine", async () => {
    const helpers = await import("../../../packages/shared/src/rotationLock.ts");
    const unlocked = helpers.INITIAL_ROTATION_STATE;
    assert.equal(unlocked.rotationLocked, false);
    assert.equal(unlocked.rotateMap, false);
    const locked = helpers.toggleRotationLock({ ...unlocked, rotateMap: true });
    assert.equal(locked.rotationLocked, true);
    assert.equal(locked.rotateMap, false);
    assert.equal(locked.resumeHeadingUp, true);
    const unlockedAgain = helpers.toggleRotationLock(locked);
    assert.equal(unlockedAgain.rotationLocked, false);
    assert.equal(unlockedAgain.rotateMap, true);
    const manualOnly = helpers.toggleHeadingUp(locked);
    assert.equal(manualOnly.rotationLocked, false);
    assert.equal(manualOnly.rotateMap, true);
  });

  it("renders a compass lock control grouped with zoom buttons and bridges taps", () => {
    for (const marker of [
      'id="rotation-lock"',
      "compass-lock-btn",
      'post({ type: "rotationlock" })',
      "window.setRotationLock",
      "rotationLocked = !!locked",
      "map.setHeading(0)",
      "map.setBearing(0)",
      "map.stopHeadingUp",
      "touchRotate: true",
      "dragRotate: true",
      "map.options.touchRotate = !rotationLocked;",
      "map.dragRotate.disable();",
      "map.dragRotate.enable();",
      "measureTouchGesturesWasEnabled",
    ]) {
      assert.ok(leaflet.includes(marker), `leaflet missing ${marker}`);
    }
    assert.ok(
      leaflet.includes(
        ".compass-lock-btn { display: flex; align-items: center; justify-content: center;",
      ),
      "compass lock icon must be centered in its circular button",
    );
    assert.ok(
      leaflet.includes(".compass-lock-btn svg { width: 15px; height: 15px; display: block; }"),
      "compass lock icon should visually match zoom glyph size",
    );
    for (const marker of [
      "RotationLockState",
      "INITIAL_ROTATION_STATE",
      "toggleRotationLock",
      "toggleHeadingUp",
      "leafletRotationLockScript",
      'message.type === "rotationlock"',
      "handleRotationLockPress",
      "setRotation",
      '"map.lockRotation"',
      '"map.unlockRotation"',
    ]) {
      assert.ok(map.includes(marker), `MapScreen missing ${marker}`);
    }
    assert.ok(!map.includes("setRotateMap"), "old boolean rotate state must be replaced");
  });
});
