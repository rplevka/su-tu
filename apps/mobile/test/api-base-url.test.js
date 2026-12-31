import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const mobileRoot = path.resolve(here, "..");
const apiBasePath = path.join(mobileRoot, "src", "lib", "apiBase.ts");
const apiPath = path.join(mobileRoot, "src", "lib", "api.ts");
const pagedPath = path.join(mobileRoot, "src", "lib", "pagedPois.ts");
const sharePath = path.join(mobileRoot, "src", "lib", "share.ts");
const mapPath = path.join(mobileRoot, "src", "screens", "MapScreen.tsx");
const readmePath = path.join(mobileRoot, "README.md");

describe("mobile API base resolution", () => {
  it("defaults to the public API and web origin, not the LAN host", async () => {
    const mod = await import("../src/lib/apiBase.ts");
    assert.equal(mod.PUBLIC_API_BASE, "https://su-tu.plevka.cz/api/v1");
    assert.equal(mod.PUBLIC_WEB_ORIGIN, "https://su-tu.plevka.cz");
    assert.equal(mod.resolveApiBase(undefined, false), "https://su-tu.plevka.cz/api/v1");
    assert.equal(mod.resolveApiBase("", false), "https://su-tu.plevka.cz/api/v1");
    assert.equal(mod.getApiBase(), "https://su-tu.plevka.cz/api/v1");
    assert.equal(mod.getWebBase(), "https://su-tu.plevka.cz");
  });

  it("uses the LAN API only with the explicit dev flag", async () => {
    const mod = await import("../src/lib/apiBase.ts");
    assert.equal(mod.DEV_LAN_API_BASE, "https://su-tu.lan.plevka.cz/api/v1");
    assert.equal(mod.resolveApiBase(undefined, true), "https://su-tu.lan.plevka.cz/api/v1");
    assert.equal(mod.resolveApiBase("https://example.test/api/v1/", true), "https://example.test/api/v1");
    assert.equal(mod.isLanApiEnabled("true"), true);
    assert.equal(mod.isLanApiEnabled("1"), false);
    assert.equal(mod.isLanApiEnabled(undefined), false);
  });

  it("reads EXPO_PUBLIC_API_URL and EXPO_PUBLIC_USE_LAN_API with dot access", async () => {
    const mod = await import("../src/lib/apiBase.ts");
    const previousUrl = process.env.EXPO_PUBLIC_API_URL;
    const previousFlag = process.env.EXPO_PUBLIC_USE_LAN_API;
    try {
      delete process.env.EXPO_PUBLIC_API_URL;
      delete process.env.EXPO_PUBLIC_USE_LAN_API;
      assert.equal(mod.getApiBase(), "https://su-tu.plevka.cz/api/v1");
      process.env.EXPO_PUBLIC_USE_LAN_API = "true";
      assert.equal(mod.getApiBase(), "https://su-tu.lan.plevka.cz/api/v1");
      process.env.EXPO_PUBLIC_API_URL = "http://localhost:8000/api/v1/";
      assert.equal(mod.getApiBase(), "http://localhost:8000/api/v1");
    } finally {
      if (previousUrl === undefined) delete process.env.EXPO_PUBLIC_API_URL;
      else process.env.EXPO_PUBLIC_API_URL = previousUrl;
      if (previousFlag === undefined) delete process.env.EXPO_PUBLIC_USE_LAN_API;
      else process.env.EXPO_PUBLIC_USE_LAN_API = previousFlag;
    }
  });

  it("keeps api, paged, share, and map code free of hardcoded LAN defaults", () => {
    const source = fs.readFileSync(apiBasePath, "utf8");
    assert.ok(source.includes("process.env.EXPO_PUBLIC_API_URL"));
    assert.ok(source.includes("process.env.EXPO_PUBLIC_USE_LAN_API"));
    assert.ok(fs.readFileSync(apiPath, "utf8").includes("./apiBase.ts"));
    assert.ok(fs.readFileSync(pagedPath, "utf8").includes("./apiBase.ts"));
    assert.ok(fs.readFileSync(sharePath, "utf8").includes("./apiBase.ts"));
    assert.ok(fs.readFileSync(mapPath, "utf8").includes("getWebBase"));
    assert.ok(!fs.readFileSync(mapPath, "utf8").includes("su-tu.lan.plevka.cz"));
    assert.ok(fs.readFileSync(readmePath, "utf8").includes("https://su-tu.plevka.cz/api/v1"));
    assert.ok(fs.readFileSync(readmePath, "utf8").includes("EXPO_PUBLIC_USE_LAN_API=true"));
  });
});
