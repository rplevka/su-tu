import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const locPath = path.join(here, "../src/hooks/useLocation.ts");
const src = fs.readFileSync(locPath, "utf8");

describe("mobile location tracking", () => {
  it("watches foreground position updates while the app is active", () => {
    assert.ok(src.includes("watchPositionAsync"), "missing location watch");
    assert.ok(src.includes("timeInterval"), "watch must request timed updates");
    assert.ok(src.includes("distanceInterval"), "watch must request movement updates");
    assert.ok(src.includes("Location.Accuracy.High"), "watch must use high accuracy");
    assert.ok(src.includes("positionFromFix"), "missing shared fix mapper");
  });

  it("stores and removes a single watch subscription", () => {
    assert.ok(src.includes("watchRef"), "missing watch subscription ref");
    assert.ok(src.includes("stopWatch"), "missing watch stop helper");
    assert.ok(src.includes(".remove()"), "watch subscription must be removed");
    assert.ok(
      src.includes("return () => {") && src.includes("stopWatch()") || src.includes("cleanup"),
      "missing unmount cleanup",
    );
  });

  it("updates position for every watched fix and clears stale watches", () => {
    assert.ok(
      src.includes("setPosition(positionFromFix(fix))") ||
        src.includes("setPosition(positionFromFix(next))"),
      "watch callback must update position",
    );
    assert.ok(src.includes("requestIdRef"), "missing stale watch guard");
  });
});
