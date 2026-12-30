import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const cs = fs.readFileSync(
  path.join(here, "../../../packages/shared/src/i18n/cs.ts"),
  "utf8",
);
const en = fs.readFileSync(
  path.join(here, "../../../packages/shared/src/i18n/en.ts"),
  "utf8",
);

const requiredKeys = [
  "tips.title",
  "tips.close",
  "tips.dontShow",
  "tips.prev",
  "tips.next",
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
  "settings.preferences",
  "settings.showTips",
];

function makeMockStore() {
  const m = new Map();
  return {
    async getItemAsync(k) {
      return m.has(k) ? m.get(k) : null;
    },
    async setItemAsync(k, v) {
      m.set(k, v);
    },
    reset() {
      m.clear();
    },
  };
}

describe("startup tips helpers and copy", () => {
  it("parses stored boolean strings with default true", async () => {
    const helpers = await import("../src/lib/tipsPreference.ts");
    assert.equal(helpers.SHOW_TIPS_STORAGE_KEY, "show_tips_on_startup");
    assert.equal(helpers.parseShowTipsPreference(null), true);
    assert.equal(helpers.parseShowTipsPreference(undefined), true);
    assert.equal(helpers.parseShowTipsPreference("true"), true);
    assert.equal(helpers.parseShowTipsPreference("1"), true);
    assert.equal(helpers.parseShowTipsPreference("false"), false);
    assert.equal(helpers.parseShowTipsPreference("0"), false);
    assert.equal(helpers.parseShowTipsPreference("garbage", false), false);
    assert.equal(helpers.parseShowTipsPreference("garbage"), true);
  });

  it("loads and persists the SecureStore fallback", async () => {
    const store = makeMockStore();
    globalThis.expoSecureStoreMock = store;
    try {
      const helpers = await import("../src/lib/tipsPreference.ts");
      assert.equal(await helpers.loadStoredShowTips(), null);
      await helpers.persistShowTips(false);
      assert.equal(store.getItemAsync ? await store.getItemAsync("show_tips_on_startup") : null, "false");
      assert.equal(await helpers.loadStoredShowTips(), false);
      await helpers.persistShowTips(true);
      assert.equal(await helpers.loadStoredShowTips(), true);
      assert.equal(await helpers.loadStoredShowTipsPendingSync(), false);
      await helpers.persistShowTipsPendingSync(true);
      assert.equal(await helpers.loadStoredShowTipsPendingSync(), true);
      await helpers.persistShowTipsPendingSync(false);
      assert.equal(await helpers.loadStoredShowTipsPendingSync(), false);
    } finally {
      delete globalThis.expoSecureStoreMock;
    }
  });

  it("resolves account precedence, missing-account default, and pending local override", async () => {
    const helpers = await import("../src/lib/tipsPreference.ts");
    assert.equal(
      helpers.resolveStartupTipsPreference({
        pendingSync: false,
        localValue: false,
        accountLoaded: true,
        accountValue: true,
      }),
      true,
    );
    assert.equal(
      helpers.resolveStartupTipsPreference({
        pendingSync: false,
        localValue: true,
        accountLoaded: true,
        accountValue: false,
      }),
      false,
    );
    assert.equal(
      helpers.resolveStartupTipsPreference({
        pendingSync: false,
        localValue: false,
        accountLoaded: true,
        accountValue: undefined,
      }),
      true,
    );
    assert.equal(
      helpers.resolveStartupTipsPreference({
        pendingSync: true,
        localValue: false,
        accountLoaded: true,
        accountValue: true,
      }),
      false,
    );
    assert.equal(
      helpers.resolveStartupTipsPreference({
        pendingSync: false,
        localValue: false,
        accountLoaded: false,
        accountValue: undefined,
      }),
      false,
    );
  });

  it("defines all startup tips and profile preference copy in both locales", () => {
    for (const key of requiredKeys) {
      assert.ok(cs.includes(`"${key}"`), `cs missing ${key}`);
      assert.ok(en.includes(`"${key}"`), `en missing ${key}`);
    }
    for (const src of [cs, en]) {
      const added = src.slice(src.indexOf('"tips.title"'));
      assert.ok(!added.includes("\u2014"), "tips copy must not use em dashes");
    }
  });

  it("moves one tip at a time with counter and boundary-disabled arrows", async () => {
    const helpers = await import("../../../packages/shared/src/tips.ts");
    assert.equal(helpers.moveTipIndex(0, 1, 5), 1);
    assert.equal(helpers.moveTipIndex(2, -1, 5), 1);
    assert.equal(helpers.moveTipIndex(0, -1, 5), 0);
    assert.equal(helpers.moveTipIndex(4, 1, 5), 4);
    assert.equal(helpers.tipCounter(0, 5), "1/5");
    assert.equal(helpers.tipCounter(4, 5), "5/5");
  });

  it("renders the mobile startup modal with all tips and checkbox", () => {
    const modalPath = path.join(here, "../src/components/StartupTipsModal.tsx");
    assert.ok(fs.existsSync(modalPath), "missing StartupTipsModal");
    const modal = fs.readFileSync(modalPath, "utf8");
    assert.ok(modal.includes("ScrollView"), "tips modal must scroll");
    assert.ok(modal.includes('testID="startup-tips-dialog"'));
    assert.ok(modal.includes('testID="tips-dont-show"'));
    assert.ok(modal.includes('testID="tips-done"'));
    assert.ok(modal.includes('testID="tips-prev"'), "missing previous tip arrow");
    assert.ok(modal.includes('testID="tips-next"'), "missing next tip arrow");
    assert.ok(modal.includes('testID="tips-counter"'), "missing numbered tip counter");
    assert.ok(modal.includes("current === 0"), "previous arrow boundary missing");
    assert.ok(modal.includes("current === TIPS.length - 1"), "next arrow boundary missing");
    assert.ok(modal.includes("moveTipIndex"), "missing shared move helper");
    assert.ok(modal.includes("tipCounter"), "missing shared counter helper");
    assert.ok(modal.includes("TIPS[current]"), "modal must render one tip at a time");
    assert.ok(!modal.includes("TIPS.map("), "modal must not render all tips at once");
    assert.ok(modal.includes("tips.prev"), "missing previous arrow label");
    assert.ok(modal.includes("tips.next"), "missing next arrow label");
    assert.ok(modal.includes('accessibilityRole="checkbox"'));
    assert.ok(modal.includes("onChangeShowOnStartup(!showOnStartup)"));
    assert.ok(modal.includes("saving?: boolean"));
    assert.ok(modal.includes("disabled={saving}"));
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
    ]) {
      assert.ok(modal.includes(key), `modal missing ${key}`);
    }
  });

  it("loads account preference before opening startup tips and syncs settings toggle", () => {
    const app = fs.readFileSync(path.join(here, "../src/App.tsx"), "utf8");
    for (const marker of [
      "StartupTipsModal",
      "loadStoredShowTips",
      "loadStoredShowTipsPendingSync",
      "persistShowTips",
      "persistShowTipsPendingSync",
      "getAccessToken",
      "patchPreferences",
      "showTipsOnStartup",
      "resolveStartupTipsPreference",
      "tipsStartupHandledRef",
      "tipsStartupHandledRef.current = true;",
      "setShowTipsOnStartupState(next);",
      "if (next) setTipsOpen(true);",
      "<StartupTipsModal",
      "visible={tipsOpen}",
      "showOnStartup={showTipsOnStartup}",
      "saving={tipsPrefSaving}",
      "onChangeShowOnStartup",
      "handleSetShowTips",
      "if (tipsPrefSaving) return;",
      "patchPreferences({ show_tips_on_startup: enabled })",
      "patchPreferences({ show_tips_on_startup: local })",
      "accountValue !== local",
      'testID="settings-show-tips"',
      'testID="settings-preference-error"',
      't("settings.preferences")',
      't("settings.showTips")',
    ]) {
      assert.ok(app.includes(marker), `App missing ${marker}`);
    }
    assert.ok(!app.includes('testID="profile-preferences"'), "preference must not live on profile");
    assert.ok(!app.includes('testID="profile-show-tips"'), "profile toggle must be removed");
    const authIndex = app.indexOf("const token = await getAccessToken();");
    const openIndex = app.indexOf("if (next) setTipsOpen(true);");
    assert.ok(authIndex >= 0 && openIndex > authIndex, "startup tips must wait for account load");
  });
});
