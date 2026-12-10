import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  DETECT_MOCK_LOCATION,
  effectiveIsMock,
  isMockDetectionEnabled,
} from "../src/lib/features.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const mobileRoot = path.resolve(here, "..");
const locPath = path.join(mobileRoot, "src", "hooks", "useLocation.ts");

function read(p) {
  return fs.readFileSync(p, "utf-8");
}

describe("mock location feature flag", () => {
  it("defaults on when the env var is absent", () => {
    assert.equal(isMockDetectionEnabled(undefined), true);
    assert.equal(DETECT_MOCK_LOCATION, true);
  });

  it("stays on for explicit true", () => {
    assert.equal(isMockDetectionEnabled("true"), true);
  });

  it("turns off only for false", () => {
    assert.equal(isMockDetectionEnabled("false"), false);
  });

  it("suppresses the reported mock flag when detection is off", () => {
    assert.equal(effectiveIsMock(true, true), true);
    assert.equal(effectiveIsMock(false, true), false);
    assert.equal(effectiveIsMock(true, false), false);
    assert.equal(effectiveIsMock(false, false), false);
  });

  it("useLocation gates is_mock through the flag", () => {
    const t = read(locPath);
    assert.ok(t.includes("DETECT_MOCK_LOCATION"), "useLocation must read the flag");
    assert.ok(t.includes("effectiveIsMock"), "useLocation must gate the mock signal");
  });
});
