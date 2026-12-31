import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const appJson = JSON.parse(fs.readFileSync(path.join(root, "app.json"), "utf8"));
const mapScreen = fs.readFileSync(path.join(root, "src", "screens", "MapScreen.tsx"), "utf8");
const appSource = fs.readFileSync(path.join(root, "src", "App.tsx"), "utf8");

describe("visit camera photo upload", () => {
  it("enables camera permission copy in Expo config and Android permission list", () => {
    const pickerPlugin = appJson.expo.plugins.find(
      (entry) => Array.isArray(entry) && entry[0] === "expo-image-picker",
    );
    assert.ok(pickerPlugin, "missing expo-image-picker plugin");
    assert.equal(typeof pickerPlugin[1].cameraPermission, "string");
    assert.ok(pickerPlugin[1].cameraPermission.length > 0);
    assert.equal(pickerPlugin[1].microphonePermission, false);
    assert.ok(appJson.expo.ios.infoPlist.NSCameraUsageDescription);
    assert.ok(appJson.expo.android.permissions.includes("android.permission.CAMERA"));
  });

  it("adds a Take photo action next to Add photos in visit review", () => {
    for (const token of [
      "onPermissionMissing",
      "handleTakeVisitPhoto",
      "take-visit-photo-button",
      't("detail.useCamera")',
      "getCameraPermissionsAsync",
      "launchCameraAsync",
      "prepareVisitPhotoDraft",
    ]) {
      assert.ok(mapScreen.includes(token), `MapScreen missing ${token}`);
    }
    assert.ok(appSource.includes("onPermissionMissing={permissions.openDialog}"));
  });

  it("checks camera permission before capture and opens permission dialog when missing", () => {
    const handlerStart = mapScreen.indexOf("const handleTakeVisitPhoto");
    assert.ok(handlerStart >= 0, "missing camera capture handler");
    const handler = mapScreen.slice(handlerStart, handlerStart + 1600);
    const checkIdx = handler.indexOf("ImagePicker.getCameraPermissionsAsync()");
    const missingIdx = handler.indexOf('onPermissionMissing?.("camera")');
    const launchIdx = handler.indexOf("ImagePicker.launchCameraAsync(");
    assert.ok(checkIdx >= 0, "must check camera permission first");
    assert.ok(missingIdx > checkIdx, "must open permission dialog when denied");
    assert.ok(launchIdx > missingIdx, "must not launch camera when permission is missing");
    assert.ok(handler.includes("if (!permission.granted)"));
  });

  it("reuses the visit photo resize and encode helper for library and camera assets", () => {
    const helperIdx = mapScreen.indexOf("async function prepareVisitPhotoDraft");
    assert.ok(helperIdx >= 0, "missing shared photo draft helper");
    const helper = mapScreen.slice(helperIdx, helperIdx + 1200);
    assert.ok(helper.includes("ImageManipulator.manipulateAsync"));
    assert.ok(helper.includes("SaveFormat.JPEG"));
    assert.ok(helper.includes("base64: true"));
    const libraryStart = mapScreen.indexOf("const handlePickVisitPhotos");
    const library = mapScreen.slice(libraryStart, libraryStart + 1800);
    assert.ok(library.includes("prepareVisitPhotoDraft("));
    const cameraStart = mapScreen.indexOf("const handleTakeVisitPhoto");
    const camera = mapScreen.slice(cameraStart, cameraStart + 1800);
    assert.ok(camera.includes("prepareVisitPhotoDraft("));
  });
});
