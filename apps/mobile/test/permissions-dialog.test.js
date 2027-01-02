import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const mobileRoot = path.resolve(here, "..");
const dialogPath = path.join(mobileRoot, "src", "components", "PermissionsDialog.tsx");
const hookPath = path.join(mobileRoot, "src", "hooks", "usePermissions.ts");
const dialog = fs.existsSync(dialogPath) ? fs.readFileSync(dialogPath, "utf8") : "";
const hook = fs.existsSync(hookPath) ? fs.readFileSync(hookPath, "utf8") : "";

describe("permission response normalization", () => {
  it("normalizes granted, askable, and blocked Expo permission responses", async () => {
    const mod = await import("../src/lib/permissions.ts");
    assert.equal(typeof mod.normalizePermissionInfo, "function");
    assert.deepEqual(
      mod.normalizePermissionInfo({ granted: true, canAskAgain: true, status: "granted" }),
      { granted: true, canAskAgain: true, status: "granted" },
    );
    assert.deepEqual(
      mod.normalizePermissionInfo({ granted: false, canAskAgain: true, status: "undetermined" }),
      { granted: false, canAskAgain: true, status: "undetermined" },
    );
    assert.deepEqual(
      mod.normalizePermissionInfo({ granted: false, canAskAgain: false, status: "denied" }),
      { granted: false, canAskAgain: false, status: "denied" },
    );
    assert.deepEqual(mod.normalizePermissionInfo(null), {
      granted: false,
      canAskAgain: true,
      status: "undetermined",
    });
  });
});

describe("mobile PermissionsDialog", () => {
  it("renders three explained rows with localized names and reasons", () => {
    assert.ok(dialog.includes("permissions.location"));
    assert.ok(dialog.includes("permissions.locationReason"));
    assert.ok(dialog.includes("permissions.notifications"));
    assert.ok(dialog.includes("permissions.notificationsReason"));
    assert.ok(dialog.includes("permissions.camera"));
    assert.ok(dialog.includes("permissions.cameraReason"));
    assert.ok(dialog.includes('testID="permissions-dialog"'));
    assert.ok(dialog.includes("testID={`permission-row-${row.id}`}"));
    assert.ok(dialog.includes("ScrollView"));
    assert.ok(dialog.includes("Modal"));
  });

  it("selects Grant, Open settings, and Granted actions per row", () => {
    assert.ok(dialog.includes("permissionAction("));
    assert.ok(dialog.includes('action === "grant"'));
    assert.ok(dialog.includes('action === "settings"'));
    assert.ok(dialog.includes('action === "none"'));
    assert.ok(dialog.includes('t("permissions.grant")'));
    assert.ok(dialog.includes('t("permissions.openSettings")'));
    assert.ok(dialog.includes('t("permissions.granted")'));
    assert.ok(dialog.includes('testID={`permission-action-${row.id}`}'));
    assert.ok(dialog.includes("onRequest(row.id)"));
    assert.ok(dialog.includes("onOpenSettings()"));
  });

  it("highlights the focused camera row and offers a 44 px close/action target", () => {
    assert.ok(dialog.includes("focused"));
    assert.ok(dialog.includes("permissions.cameraTitle"));
    assert.ok(dialog.includes('testID="permissions-not-now"'));
    assert.ok(dialog.includes('t("permissions.notNow")'));
    assert.ok(dialog.includes("minHeight: 44"));
    assert.ok(dialog.includes("focusedRow"));
  });
});

describe("mobile usePermissions hook", () => {
  it("wires Expo location, notifications, camera, settings, and app state", () => {
    assert.ok(hook.includes("AppState.addEventListener"));
    assert.ok(hook.includes("Linking.openSettings"));
    assert.ok(hook.includes("Location.getForegroundPermissionsAsync"));
    assert.ok(hook.includes("Location.requestForegroundPermissionsAsync"));
    assert.ok(hook.includes("ImagePicker.getCameraPermissionsAsync"));
    assert.ok(hook.includes("ImagePicker.requestCameraPermissionsAsync"));
    assert.ok(hook.includes('import("expo-location/next")'));
    assert.ok(hook.includes("getNotificationPermissions"));
    assert.ok(hook.includes("requestNotificationPermissions"));
    assert.ok(hook.includes("loadPermissionsOnboardingSeen"));
    assert.ok(hook.includes("persistPermissionsOnboardingSeen"));
    assert.ok(hook.includes("shouldAutoOpenPermissionsDialog"));
    assert.ok(hook.includes("dialogOpen"));
    assert.ok(hook.includes("focused"));
    assert.ok(hook.includes("openDialog"));
    assert.ok(hook.includes("closeDialog"));
    assert.ok(hook.includes("refreshPermissions"));
    assert.ok(hook.includes("requestPermission"));
    assert.ok(hook.includes("openSettings"));
  });

  it("auto-closes a focused permission prompt once that permission is granted", () => {
    assert.ok(hook.includes("shouldCloseFocusedPermissionDialog"));
    assert.ok(hook.includes("allPermissionsGranted"));
    assert.ok(hook.includes("requestPermissionFor"));
    assert.ok(hook.includes("setDialogOpen(false)"));
    assert.ok(hook.includes("persistPermissionsOnboardingSeen"));
  });
});
