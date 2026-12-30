import { describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(here, "..", "..");
const mapPage = fs.readFileSync(path.join(webRoot, "src", "routes", "MapPage.tsx"), "utf8");
const profilePage = fs.readFileSync(
  path.join(webRoot, "src", "routes", "ProfilePage.tsx"),
  "utf8",
);
const dialog = fs.readFileSync(
  path.join(webRoot, "src", "components", "StartupTipsDialog.tsx"),
  "utf8",
);
const hook = fs.readFileSync(
  path.join(webRoot, "src", "hooks", "useTipsPreference.ts"),
  "utf8",
);
const mapCss = fs.readFileSync(path.join(webRoot, "src", "styles", "map.css"), "utf8");
const profileCss = fs.readFileSync(path.join(webRoot, "src", "styles", "profile.css"), "utf8");

describe("web startup tips", () => {
  it("shows the dialog once after the account preference is ready", () => {
    expect(mapPage).toContain(
      "useTipsPreference({ authed, me: meQuery.data, meLoading: meQuery.isLoading })",
    );
    expect(mapPage).toContain("startupTipsHandled");
    expect(mapPage).toContain("if (!tipsPref.ready || startupTipsHandled) return;");
    expect(mapPage).toContain("if (tipsPref.showTips) setTipsOpen(true);");
    expect(mapPage).toContain("<StartupTipsDialog");
    expect(mapPage).toContain("showOnStartup={tipsPref.showTips}");
    expect(mapPage).toContain("onShowOnStartupChange");
  });

  it("renders all five tips with the persisted do-not-show checkbox", () => {
    expect(dialog).toContain('data-testid="startup-tips-dialog"');
    for (const key of [
      "tips.rotateTitle",
      "tips.rotateBody",
      "tips.measureTitle",
      "tips.measureBody",
      "tips.locateTitle",
      "tips.locateBody",
      "tips.navigateTitle",
      "tips.navigateBody",
      "tips.collectTitle",
      "tips.collectBody",
      "tips.dontShow",
      "tips.close",
    ]) {
      expect(dialog).toContain(key);
    }
    expect(dialog).toContain("checked={!showOnStartup}");
    expect(dialog).toContain('data-testid="tips-dont-show"');
    expect(dialog).toContain('data-testid="tips-done"');
    expect(mapCss).toContain(".tips-sheet");
    expect(mapCss).toContain(".tips-list");
  });

  it("persists locally and syncs the account preference", () => {
    expect(hook).toContain("loadLocalShowTips");
    expect(hook).toContain("persistLocalShowTips");
    expect(hook).toContain("const ready = !authed || !meLoading;");
    expect(hook).toContain("showTipsOnStartup");
    expect(hook).toContain("patchPreferences({ show_tips_on_startup: enabled })");
    expect(hook).toContain('qc.setQueryData(["me"], updated)');
    expect(hook).toContain("setError(true)");
  });

  it("offers the re-enable preference on the profile page", () => {
    expect(profilePage).toContain(
      "useTipsPreference({ authed, me: meQ.data, meLoading: meQ.isLoading })",
    );
    expect(profilePage).toContain('data-testid="profile-preferences"');
    expect(profilePage).toContain('data-testid="profile-show-tips"');
    expect(profilePage).toContain("profile.preferences");
    expect(profilePage).toContain("profile.showTips");
    expect(profilePage).toContain("profile-preference-error");
    expect(profileCss).toContain(".profile-preference");
  });
});
