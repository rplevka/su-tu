import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const appPath = path.join(here, "..", "src", "App.tsx");
const app = fs.readFileSync(appPath, "utf8");

describe("App permissions onboarding wiring", () => {
  it("renders PermissionsDialog before startup tips and wires all callbacks", () => {
    assert.ok(app.includes('import { usePermissions } from "./hooks/usePermissions"'));
    assert.ok(app.includes('import { PermissionsDialog } from "./components/PermissionsDialog"'));
    assert.ok(app.includes("const permissions = usePermissions();"));
    assert.ok(app.includes("<PermissionsDialog"));
    assert.ok(app.includes("visible={permissions.dialogOpen}"));
    assert.ok(app.includes("statuses={permissions.statuses}"));
    assert.ok(app.includes("focused={permissions.focused}"));
    assert.ok(app.includes("onRequest={(id) => void permissions.requestPermission(id)}"));
    assert.ok(app.includes("onOpenSettings={() => void permissions.openSettings()}"));
    assert.ok(app.includes("onClose={() => void permissions.closeDialog()}"));
    const permDialogIdx = app.indexOf("<PermissionsDialog");
    const tipsIdx = app.indexOf("<StartupTipsModal");
    assert.ok(permDialogIdx >= 0 && tipsIdx > permDialogIdx);
  });

  it("waits for permissions onboarding before opening startup tips", () => {
    assert.ok(app.includes("startupTipsWanted"));
    assert.ok(app.includes("setStartupTipsWanted(next);"));
    assert.ok(app.includes("if (!permissions.ready || permissions.dialogOpen) return;"));
    const tipEffectStart = app.indexOf("if (!startupTipsWanted || !permissions.ready || permissions.dialogOpen) return;");
    assert.ok(tipEffectStart >= 0, "tips must wait for permissions ready and dialog closed");
    const tipEffect = app.slice(tipEffectStart, tipEffectStart + 400);
    assert.ok(tipEffect.includes("if (next) setTipsOpen(true);"));
    assert.ok(!tipEffect.includes("setShowTipsOnStartupState"));
  });

  it("defers auto-locate until permissions are ready and onboarding closes", () => {
    const autoStart = app.indexOf("const autoLocatedRef = useRef(false);");
    assert.ok(autoStart >= 0);
    const autoBlock = app.slice(autoStart, autoStart + 700);
    assert.ok(autoBlock.includes("if (!permissions.ready || permissions.dialogOpen) return;"));
    assert.ok(autoBlock.includes("if (autoLocatedRef.current) return;"));
    assert.ok(autoBlock.includes("autoLocatedRef.current = true;"));
    assert.ok(autoBlock.includes("if (permissions.statuses.location.granted)"));
    assert.ok(autoBlock.includes("void locate();"));
  });

  it("opens the location permission dialog when locating without permission", () => {
    const handlerStart = app.indexOf("const handleLocatePress");
    assert.ok(handlerStart >= 0, "missing guarded locate handler");
    const handler = app.slice(handlerStart, handlerStart + 400);
    assert.ok(handler.includes("permissions.openDialog(\"location\")"));
    assert.ok(handler.includes("if (!permissions.statuses.location.granted)"));
    assert.ok(handler.includes("locate();"));
    assert.ok(app.includes("onLocate={handleLocatePress}"));
  });
});
