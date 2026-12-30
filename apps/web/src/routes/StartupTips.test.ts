import { describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { StartupTipsDialog } from "../components/StartupTipsDialog";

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
    expect(mapPage).toContain(
      "if (poiParam || selected || selectedCandidate || mapSheetsOpen(sheets)) return;",
    );
    expect(mapPage).toContain("if (tipsPref.showTips) setTipsOpen(true);");
    expect(mapPage).toContain("<StartupTipsDialog");
    expect(mapPage).toContain("showOnStartup={tipsPref.showTips}");
    expect(mapPage).toContain("onShowOnStartupChange");
    expect(mapPage).toContain("saving={tipsPref.saving}");
  });

  it("renders one tip at a time with numbered arrows", () => {
    const html = renderToStaticMarkup(
      createElement(StartupTipsDialog, {
        open: true,
        onClose: () => undefined,
        showOnStartup: true,
        onShowOnStartupChange: () => undefined,
      }),
    );
    expect(html).toContain('role="dialog"');
    expect(html).toContain('data-testid="startup-tips-dialog"');
    expect(html).toContain("Kompas a sever");
    expect(html).not.toContain("Měření vzdálenosti");
    expect(html.split('class="tips-item"').length - 1).toBe(1);
    expect(html).toContain('data-testid="tips-counter"');
    expect(html).toContain(">1/5<");
    expect(html).toContain('data-testid="tips-prev"');
    expect(html).toContain('data-testid="tips-next"');
    expect(html).toContain("aria-label=\"Předchozí tip\"");
    expect(html).toContain("aria-label=\"Další tip\"");
    expect(html).toContain('data-testid="tips-dont-show"');
    expect(html).toContain('data-testid="tips-done"');
    expect(html).not.toContain(" checked");
    const hideHtml = renderToStaticMarkup(
      createElement(StartupTipsDialog, {
        open: true,
        onClose: () => undefined,
        showOnStartup: false,
        onShowOnStartupChange: () => undefined,
        saving: true,
      }),
    );
    expect(hideHtml).toContain(" checked");
    expect(hideHtml).toContain("disabled");
    expect(
      renderToStaticMarkup(
        createElement(StartupTipsDialog, {
          open: false,
          onClose: () => undefined,
          showOnStartup: true,
          onShowOnStartupChange: () => undefined,
        }),
      ),
    ).toBe("");
    expect(dialog).toContain("useState(0)");
    expect(dialog).toContain("moveTipIndex");
    expect(dialog).toContain("tipCounter");
    expect(dialog).toContain("TIP_KEYS[current]");
    expect(dialog).toContain("disabled={current === 0}");
    expect(dialog).toContain("disabled={current === TIP_KEYS.length - 1}");
    expect(dialog).toContain('data-testid="tips-prev"');
    expect(dialog).toContain('data-testid="tips-next"');
    expect(dialog).toContain('data-testid="tips-counter"');
    expect(dialog).toContain("disabled={saving}");
    expect(dialog).toContain("checked={!showOnStartup}");
    expect(mapCss).toContain(".tips-sheet");
    expect(mapCss).toContain(".tips-list");
    expect(mapCss).toContain(".tips-nav");
  });

  it("persists locally, syncs the account preference, and keeps pending local fallback", () => {
    expect(hook).toContain("loadLocalShowTips");
    expect(hook).toContain("loadLocalShowTipsPendingSync");
    expect(hook).toContain("persistLocalShowTips");
    expect(hook).toContain("persistLocalShowTipsPendingSync");
    expect(hook).toContain("resolveShowTipsPreference");
    expect(hook).toContain("const showTips = resolveShowTipsPreference({");
    expect(hook).toContain("const ready = !authed || !meLoading;");
    expect(hook).toContain("if (saving) return;");
    expect(hook).toContain("setPendingSync(true);");
    expect(hook).toContain("setPendingSync(false);");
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
