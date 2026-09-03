import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const mobileRoot = path.resolve(here, "..");
const sharedRoot = path.resolve(mobileRoot, "../../packages/shared");
const apiPath = path.join(mobileRoot, "src", "lib", "api.ts");
const mapPath = path.join(mobileRoot, "src", "screens", "MapScreen.tsx");
const locPath = path.join(mobileRoot, "src", "hooks", "useLocation.ts");
const sharedSchemasPath = path.join(sharedRoot, "src", "schemas.ts");

function read(p) {
  return fs.readFileSync(p, "utf-8");
}

describe("shared visit input anti-cheat plumbing", () => {
  it("VisitRequestSchema accepts optional is_mock and speed_mps", () => {
    const t = read(sharedSchemasPath);
    assert.ok(t.includes("VisitRequestSchema"), "missing VisitRequestSchema");
    assert.ok(t.includes("is_mock"), "missing is_mock in shared schema");
    assert.ok(t.includes("speed_mps"), "missing speed_mps in shared schema");
  });
});

describe("mobile PostVisitInput anti-cheat fields", () => {
  it("PostVisitInput has optional is_mock boolean", () => {
    const t = read(apiPath);
    assert.ok(t.includes("PostVisitInput"), "missing PostVisitInput");
    assert.ok(t.includes("is_mock"), "missing is_mock in PostVisitInput");
  });

  it("PostVisitInput has optional speed_mps number or null", () => {
    const t = read(apiPath);
    assert.ok(t.includes("speed_mps"), "missing speed_mps in PostVisitInput");
  });

  it("postVisit passes input through as JSON", () => {
    const t = read(apiPath);
    assert.ok(t.includes("JSON.stringify(input)"), "postVisit must pass input through as JSON");
  });
});

describe("useLocation anti-cheat signals", () => {
  it("MobilePosition exposes is_mock boolean and speed_mps number or null", () => {
    const t = read(locPath);
    assert.ok(t.includes("MobilePosition"), "missing MobilePosition");
    assert.ok(t.includes("is_mock"), "missing is_mock in MobilePosition");
    assert.ok(t.includes("speed_mps"), "missing speed_mps in MobilePosition");
  });

  it("locate sources is_mock from mocked flag defaulting to false", () => {
    const t = read(locPath);
    assert.ok(t.includes("mocked"), "must read expo-location mocked flag");
    assert.ok(t.includes("is_mock"), "must map mocked flag to is_mock");
  });

  it("locate sources speed_mps from speed defaulting to null", () => {
    const t = read(locPath);
    // expo-location exposes speed on coords
    assert.ok(t.includes("speed"), "must read expo-location speed");
    assert.ok(t.includes("speed_mps"), "must map speed to speed_mps");
  });
});

describe("MapScreen collect anti-cheat wiring", () => {
  it("postVisit call forwards is_mock and speed_mps from fix", () => {
    const t = read(mapPath);
    assert.ok(t.includes("postVisit"), "missing postVisit call");
    assert.ok(t.includes("is_mock"), "MapScreen must forward is_mock to postVisit");
    assert.ok(t.includes("speed_mps"), "MapScreen must forward speed_mps to postVisit");
  });

  it("MOCK_LOCATION renders server detail like TOO_FAR", () => {
    const t = read(mapPath);
    assert.ok(t.includes("MOCK_LOCATION"), "missing MOCK_LOCATION mapping");
    const idx = t.indexOf("MOCK_LOCATION");
    const slice = t.slice(Math.max(0, idx - 400), idx + 600);
    assert.ok(slice.includes("e.detail"), "MOCK_LOCATION must show server detail");
  });

  it("TOO_FAST renders server detail like TOO_FAR", () => {
    const t = read(mapPath);
    assert.ok(t.includes("TOO_FAST"), "missing TOO_FAST mapping");
    const idx = t.indexOf("TOO_FAST");
    const slice = t.slice(Math.max(0, idx - 400), idx + 600);
    assert.ok(slice.includes("e.detail"), "TOO_FAST must show server detail");
  });
});
