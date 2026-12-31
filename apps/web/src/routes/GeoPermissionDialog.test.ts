import { afterEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { GeoPermissionDialog } from "../components/GeoPermissionDialog";

const here = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(here, "..", "..");
const mapPage = fs.readFileSync(path.join(webRoot, "src", "routes", "MapPage.tsx"), "utf8");
const geoHook = fs.readFileSync(path.join(webRoot, "src", "hooks", "useGeolocation.ts"), "utf8");
const dialogSource = fs.readFileSync(
  path.join(webRoot, "src", "components", "GeoPermissionDialog.tsx"),
  "utf8",
);
const mapCss = fs.readFileSync(path.join(webRoot, "src", "styles", "map.css"), "utf8");

function makeStorage() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => (m.has(k) ? (m.get(k) as string) : null),
    setItem: (k: string, v: string) => {
      m.set(k, v);
    },
    removeItem: (k: string) => {
      m.delete(k);
    },
    clear: () => {
      m.clear();
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("web geolocation permission dialog", () => {
  it("persists the first-visit seen flag in localStorage", async () => {
    vi.stubGlobal("localStorage", makeStorage());
    const mod = await import("../lib/permissions");
    expect(mod.PERMISSIONS_ONBOARDING_SEEN_KEY).toBe("permissions_onboarding_seen_v1");
    expect(mod.loadPermissionsOnboardingSeen()).toBe(false);
    mod.persistPermissionsOnboardingSeen();
    expect(mod.loadPermissionsOnboardingSeen()).toBe(true);
    expect(localStorage.getItem("permissions_onboarding_seen_v1")).toBe("true");
  });

  it("keeps returning-user denied flow single-dialog before opening tips", async () => {
    const mod = await import("../lib/permissions");
    const base = {
      tipsReady: true,
      handled: false,
      geoPermissionOpen: false,
      geoLoading: false,
      geoStartupSettled: false,
    };
    expect(mod.shouldOpenStartupTips(base)).toBe(false);
    const denied = {
      ...base,
      geoPermissionOpen: true,
      geoStartupSettled: true,
    };
    expect(mod.shouldOpenStartupTips(denied)).toBe(false);
    expect(
      mod.shouldOpenStartupTips({ ...denied, geoPermissionOpen: false }),
    ).toBe(true);
    expect(
      mod.shouldOpenStartupTips({
        ...base,
        geoStartupSettled: true,
        geoLoading: true,
      }),
    ).toBe(false);
    expect(
      mod.shouldOpenStartupTips({ ...base, geoStartupSettled: true }),
    ).toBe(true);
  });

  it("renders the localized location reason with retry and close actions only", () => {
    expect(
      renderToStaticMarkup(
        createElement(GeoPermissionDialog, {
          open: false,
          onRetry: () => undefined,
          onClose: () => undefined,
        }),
      ),
    ).toBe("");
    const html = renderToStaticMarkup(
      createElement(GeoPermissionDialog, {
        open: true,
        onRetry: () => undefined,
        onClose: () => undefined,
      }),
    );
    expect(html).toContain('data-testid="geo-permission-dialog"');
    expect(html).toContain('data-testid="geo-permission-retry"');
    expect(html).toContain('data-testid="geo-permission-close"');
    expect(html).toContain("Poloha");
    expect(html).toContain("vzdalenost");
    expect(html).not.toContain("Open settings");
    expect(html).not.toContain("Otevřít nastavení");
    expect(html).not.toContain("data-testid=\"geo-permission-settings\"");
  });

  it("uses only browser retry and close actions, never Android settings", () => {
    expect(dialogSource).toContain("onRetry");
    expect(dialogSource).toContain("onClose");
    expect(dialogSource).toContain("geo-permission-dialog");
    expect(dialogSource).toContain("common.retry");
    expect(dialogSource).not.toContain("openSettings");
    expect(dialogSource).not.toContain("permissions.openSettings");
    expect(mapCss).toContain(".geo-permission-dialog");
  });

  it("shows the dialog on first visit or denied/unavailable geolocation", () => {
    expect(mapPage).toContain("GeoPermissionDialog");
    expect(mapPage).toContain("loadPermissionsOnboardingSeen");
    expect(mapPage).toContain("persistPermissionsOnboardingSeen");
    expect(mapPage).toContain("geoPermissionOpen");
    expect(mapPage).toContain("geoStartupSettled");
    expect(mapPage).toContain("shouldOpenStartupTips({");
    expect(mapPage).toContain("geoErrorCode === 1 || geoErrorCode === 2");
    expect(mapPage).toContain("if (!loadPermissionsOnboardingSeen())");
    expect(mapPage).toContain("setGeoPermissionOpen(true)");
    expect(geoHook).toContain("errorCode");
    expect(geoHook).toContain("setErrorCode(err.code)");
  });

  it("wires Retry to locate and Close to persisting the seen flag", () => {
    const retryStart = mapPage.indexOf("const handleGeoPermissionRetry");
    expect(retryStart).toBeGreaterThan(-1);
    const retry = mapPage.slice(retryStart, retryStart + 350);
    expect(retry).toContain("persistPermissionsOnboardingSeen()");
    expect(retry).toContain("setGeoPermissionOpen(false)");
    expect(retry).toContain("locate()");
    const closeStart = mapPage.indexOf("const handleGeoPermissionClose");
    expect(closeStart).toBeGreaterThan(-1);
    const close = mapPage.slice(closeStart, closeStart + 250);
    expect(close).toContain("persistPermissionsOnboardingSeen()");
    expect(close).toContain("setGeoPermissionOpen(false)");
    expect(mapPage).toContain("onRetry={handleGeoPermissionRetry}");
    expect(mapPage).toContain("onClose={handleGeoPermissionClose}");
  });
});
