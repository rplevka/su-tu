import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const mobileRoot = path.resolve(here, "..");
const mapPath = path.join(mobileRoot, "src", "screens", "MapScreen.tsx");
const hookPath = path.join(mobileRoot, "src", "hooks", "useInAppNavigation.ts");
const appJsonPath = path.join(mobileRoot, "app.json");
const csPath = path.join(mobileRoot, "..", "..", "packages", "shared", "src", "i18n", "cs.ts");
const enPath = path.join(mobileRoot, "..", "..", "packages", "shared", "src", "i18n", "en.ts");

const map = fs.readFileSync(mapPath, "utf8");
const hook = fs.readFileSync(hookPath, "utf8");
const appJson = JSON.parse(fs.readFileSync(appJsonPath, "utf8"));
const cs = fs.readFileSync(csPath, "utf8");
const en = fs.readFileSync(enPath, "utf8");

describe("mobile detail sheet navigation actions", () => {
  it("offers in-app line-of-sight and external navigation buttons", () => {
    assert.ok(map.includes('testID="navigate-in-app-button"'));
    assert.ok(map.includes('testID="navigate-external-button"'));
    assert.ok(map.includes('t("nav.inApp")'));
    assert.ok(map.includes('t("nav.external")'));
    assert.ok(map.includes("handleNavigateInApp(selected)"));
    assert.ok(map.includes("handleExternalNavigation(selected)"));
  });

  it("starts in-app navigation, closes the sheet and draws the line", () => {
    assert.ok(map.includes("setNavigationTarget({"));
    assert.ok(map.includes("navFitPending.current = true"));
    assert.ok(map.includes("closeDetail();"));
    assert.ok(map.includes("leafletNavigationScript("));
    assert.ok(map.includes("from: { lat: navigationOriginLat, lon: navigationOriginLon }"));
    assert.ok(map.includes("fit: navFitPending.current"));
    assert.ok(map.includes("sendMap(leafletNavigationScript(null))"));
    assert.ok(map.includes('testID="navigation-stop-button"'));
    assert.ok(map.includes("handleStopNavigation"));
  });

  it("keeps the distance HUD visible during navigation", () => {
    assert.ok(map.includes('testID="navigation-hud"'));
    assert.ok(map.includes('testID="navigation-distance"'));
    assert.ok(map.includes("formatDistance(navStatus.distanceM, units)"));
    assert.ok(map.includes("navStatus?.relativeDeg"));
    assert.ok(map.includes('testID="navigation-error"'));
    assert.ok(map.includes("useInAppNavigation({"));
  });

  it("sends geo coords to external navigation apps with a web fallback", () => {
    assert.ok(map.includes("Linking.openURL(buildGeoNavigationUrl(lat, lon, name))"));
    assert.ok(map.includes("Linking.openURL(buildMapyNavigationUrl(lat, lon, name))"));
    assert.ok(map.includes('t("nav.externalFailed")'));
    assert.ok(map.includes('testID="navigate-error"'));
  });
});

describe("in-app navigation session", () => {
  it("starts the expo-location background session with lock-screen notification", () => {
    assert.ok(hook.includes('from "expo-location/next"'));
    assert.ok(hook.includes("ensureBackgroundSessionStarted"));
    assert.ok(hook.includes("stopBackgroundSession"));
    assert.ok(hook.includes("watchPosition("));
    assert.ok(hook.includes("LocationProfile.OTHER_NAVIGATION"));
    assert.ok(hook.includes("notificationTitle"));
    assert.ok(hook.includes("notificationBody"));
    assert.ok(hook.includes("notificationColor"));
    assert.ok(hook.includes("stopOnTaskRemoved: true"));
    assert.ok(hook.includes("navigationNotificationText"));
  });

  it("requests location and notification permissions and updates the notification", () => {
    assert.ok(hook.includes("getForegroundPermissions"));
    assert.ok(hook.includes("requestForegroundPermissions"));
    assert.ok(hook.includes("getNotificationPermissions"));
    assert.ok(hook.includes("requestNotificationPermissions"));
    assert.ok(hook.includes("syncNotification()"));
    assert.ok(hook.includes("ensureBackgroundSessionStarted(next)"));
  });

  it("streams compass heading from the background-safe native sensor", () => {
    const sensorPath = path.join(mobileRoot, "src", "lib", "headingSensor.ts");
    const moduleConfigPath = path.join(
      mobileRoot,
      "modules",
      "sutu-heading",
      "expo-module.config.json",
    );
    const kotlinPath = path.join(
      mobileRoot,
      "modules",
      "sutu-heading",
      "android",
      "src",
      "main",
      "java",
      "cz",
      "sutu",
      "heading",
      "HeadingModule.kt",
    );
    assert.ok(hook.includes("getHeadingSensor"));
    assert.ok(hook.includes("createHeadingSmoother"));
    assert.ok(hook.includes('addListener("headingChanged"'));
    assert.ok(hook.includes("sensor.start()"));
    assert.ok(hook.includes("sensor?.stop()"));
    assert.ok(hook.includes("headingSub?.remove()"));
    assert.ok(hook.includes("NOTIFICATION_HEADING_THROTTLE_MS"));
    assert.ok(fs.existsSync(sensorPath), "missing headingSensor helper");
    assert.ok(fs.existsSync(moduleConfigPath), "missing local heading module config");
    const kotlin = fs.readFileSync(kotlinPath, "utf8");
    assert.ok(kotlin.includes('Name("SutuHeading")'));
    assert.ok(kotlin.includes('Events("headingChanged")'));
    assert.ok(kotlin.includes("Sensor.TYPE_ROTATION_VECTOR"));
    assert.ok(kotlin.includes("SENSOR_DELAY_UI"));
    assert.ok(kotlin.includes("GeomagneticField"));
    assert.ok(!kotlin.includes("OnActivityEntersBackground"));
  });

  it("cleans up the watcher, sensor and foreground service", () => {
    assert.ok(hook.includes("handle?.dispose()"));
    assert.ok(hook.includes("cancelled = true"));
    assert.ok(hook.includes("notifyChain.finally"));
    assert.ok(hook.includes("stopBackgroundSession().catch"));
  });
});

describe("foreground service manifest config and copy", () => {
  it("enables Android foreground service permissions and notification icon", () => {
    const perms = appJson.expo.android.permissions;
    assert.ok(perms.includes("android.permission.FOREGROUND_SERVICE"));
    assert.ok(perms.includes("android.permission.FOREGROUND_SERVICE_LOCATION"));
    assert.ok(perms.includes("android.permission.POST_NOTIFICATIONS"));
    const locationPlugin = appJson.expo.plugins.find(
      (entry) => Array.isArray(entry) && entry[0] === "expo-location",
    );
    assert.ok(locationPlugin, "missing expo-location plugin");
    assert.equal(locationPlugin[1].isAndroidForegroundServiceEnabled, true);
    assert.equal(
      locationPlugin[1].androidForegroundServiceIcon,
      "./assets/notification-icon.png",
    );
    assert.ok(
      fs.existsSync(path.join(mobileRoot, "assets", "notification-icon.png")),
      "missing notification icon asset",
    );
  });

  it("defines navigation copy in both locales", () => {
    for (const [name, src] of [
      ["cs", cs],
      ["en", en],
    ]) {
      for (const key of [
        "nav.inApp",
        "nav.external",
        "nav.stop",
        "nav.stopShort",
        "nav.externalFailed",
      ]) {
        assert.ok(src.includes(`"${key}"`), `missing ${key} in ${name}`);
      }
    }
  });
});
