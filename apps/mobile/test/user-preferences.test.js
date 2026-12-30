import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const api = fs.readFileSync(path.join(here, "../src/lib/api.ts"), "utf8");

describe("mobile user preferences API client", () => {
  it("types preferences on /me and sends PATCH /me/preferences", () => {
    assert.ok(api.includes("export type UserPreferences"), "missing UserPreferences type");
    assert.ok(api.includes("show_tips_on_startup"), "missing show_tips_on_startup key");
    assert.ok(api.includes("preferences?: UserPreferences"), "MeResponse missing preferences");
    assert.ok(api.includes('apiFetch("/me/preferences"'), "missing preferences endpoint");
    assert.ok(api.includes('method: "PATCH"'), "preferences update must use PATCH");
    assert.ok(api.includes("export async function patchPreferences"), "missing patchPreferences");
    assert.ok(api.includes("PATCH /me/preferences failed"), "missing preference error prefix");
    assert.ok(api.includes("t.slice(0, 300)"), "mobile errors keep first 300 chars");
    assert.ok(api.includes("showTipsOnStartup"), "api should expose default-true resolver");
  });

  it("defaults startup tips to true when preferences are missing and honors explicit false", async () => {
    const helpers = await import("../src/lib/preferences.ts");
    assert.equal(helpers.DEFAULT_USER_PREFERENCES.show_tips_on_startup, true);
    assert.equal(helpers.showTipsOnStartup(undefined), true);
    assert.equal(helpers.showTipsOnStartup(null), true);
    assert.equal(helpers.showTipsOnStartup({}), true);
    assert.equal(helpers.showTipsOnStartup({ show_tips_on_startup: true }), true);
    assert.equal(helpers.showTipsOnStartup({ show_tips_on_startup: false }), false);
  });
});
