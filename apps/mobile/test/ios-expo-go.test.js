import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const mobileRoot = path.resolve(here, "..");
const appJson = JSON.parse(fs.readFileSync(path.join(mobileRoot, "app.json"), "utf8"));
const apiPath = path.join(mobileRoot, "src", "lib", "api.ts");
const pagedPath = path.join(mobileRoot, "src", "lib", "pagedPois.ts");
const navigationHookPath = path.join(mobileRoot, "src", "hooks", "useInAppNavigation.ts");
const readmePath = path.join(mobileRoot, "README.md");

describe("Expo Go iOS app config", () => {
  it("defines an iOS bundle identifier and build metadata", () => {
    const ios = appJson.expo.ios;
    assert.equal(ios.bundleIdentifier, "cz.sutu.app");
    assert.ok(ios.buildNumber);
    assert.equal(ios.config?.usesNonExemptEncryption, false);
  });

  it("declares location, photo library, and camera usage strings", () => {
    const info = appJson.expo.ios.infoPlist;
    assert.ok(info.NSLocationWhenInUseUsageDescription);
    assert.ok(info.NSPhotoLibraryUsageDescription);
    assert.ok(info.NSCameraUsageDescription);
    const pickerPlugin = appJson.expo.plugins.find(
      (entry) => Array.isArray(entry) && entry[0] === "expo-image-picker"
    );
    assert.ok(pickerPlugin, "missing expo-image-picker plugin");
    assert.ok(pickerPlugin[1].photosPermission);
    assert.ok(typeof pickerPlugin[1].cameraPermission === "string");
    assert.equal(pickerPlugin[1].microphonePermission, false);
  });

  it("enables iOS background mode only for native navigation builds", () => {
    const locationPlugin = appJson.expo.plugins.find(
      (entry) => Array.isArray(entry) && entry[0] === "expo-location"
    );
    assert.ok(locationPlugin, "missing expo-location plugin");
    assert.ok(locationPlugin[1].locationWhenInUsePermission);
    assert.equal(locationPlugin[1].isIosBackgroundLocationEnabled, true);
  });

  it("uses the SDK 59 splash plugin instead of the removed splash field", () => {
    assert.equal(appJson.expo.splash, undefined);
    const splashPlugin = appJson.expo.plugins.find(
      (entry) => Array.isArray(entry) && entry[0] === "expo-splash-screen"
    );
    assert.ok(splashPlugin, "missing expo-splash-screen plugin");
    assert.equal(splashPlugin[1].image, "./assets/splash.png");
  });

  it("keeps Expo native modules aligned with SDK 59", () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(mobileRoot, "package.json"), "utf8"));
    for (const name of [
      "expo-haptics",
      "expo-image-manipulator",
      "expo-image-picker",
      "expo-location",
      "expo-network",
      "expo-secure-store",
      "expo-splash-screen",
    ]) {
      assert.match(pkg.dependencies[name] ?? "", /^~59\./, `${name} must match SDK 59`);
    }
  });
});

describe("Expo Go API and navigation fallbacks", () => {
  it("defaults the mobile client to the public live API", () => {
    const apiBasePath = path.join(mobileRoot, "src", "lib", "apiBase.ts");
    const source = fs.readFileSync(apiBasePath, "utf8");
    assert.ok(
      source.includes("https://su-tu.plevka.cz/api/v1"),
      "apiBase.ts must default to the public live API for Expo Go"
    );
    for (const file of [apiPath, pagedPath]) {
      assert.ok(
        fs.readFileSync(file, "utf8").includes("./apiBase.ts"),
        `${path.basename(file)} must use the shared API base resolver`
      );
    }
  });

  it("falls back to classic expo-location when next is unavailable", () => {
    const hook = fs.readFileSync(navigationHookPath, "utf8");
    assert.ok(hook.includes('import * as Location from "expo-location"'));
    assert.ok(hook.includes('import("expo-location/next")'));
    assert.ok(hook.includes("Location.watchPositionAsync"));
    assert.ok(hook.includes("Location.watchHeadingAsync"));
    assert.ok(hook.includes("backgroundSessionActive"));
    assert.ok(hook.includes("startClassicPosition"));
    assert.ok(hook.includes('Platform.OS === "android"'));
  });

  it("opens Apple Maps for external navigation on iOS", () => {
    const map = fs.readFileSync(path.join(mobileRoot, "src", "screens", "MapScreen.tsx"), "utf8");
    const nav = fs.readFileSync(path.join(mobileRoot, "src", "lib", "navigation.ts"), "utf8");
    assert.ok(nav.includes("buildAppleMapsNavigationUrl"));
    assert.ok(nav.includes("https://maps.apple.com/?daddr="));
    assert.ok(map.includes("buildAppleMapsNavigationUrl(lat, lon, name)"));
    assert.ok(map.includes('Platform.OS === "ios"'));
  });

  it("documents the Expo Go test flow", () => {
    const readme = fs.readFileSync(readmePath, "utf8");
    assert.ok(readme.includes("Expo Go"));
    assert.ok(readme.includes("QR"));
    assert.ok(readme.includes("https://su-tu.plevka.cz/api/v1"));
    assert.ok(readme.includes("EXPO_PUBLIC_USE_LAN_API=true"));
    assert.ok(readme.includes("Apple Maps"));
  });
});
