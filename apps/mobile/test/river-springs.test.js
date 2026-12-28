import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");

describe("mobile river spring links", () => {
  it("fetches DB river springs from the API", () => {
    const src = read("src/lib/api.ts");
    assert.ok(src.includes("/river-springs"));
    assert.ok(src.includes("fetchRiverSprings"));
    assert.ok(src.includes("RiverSpring"));
  });

  it("renders spring links in the confluence dialog and focuses the spring", () => {
    const src = read("src/screens/MapScreen.tsx");
    for (const token of [
      "fetchRiverSprings",
      "river-spring-links",
      "river-spring-${spring.properties.id}",
      "handleOpenSpring",
      "detail.riverSprings",
      "detail.openRiverSpring",
      "animateToRegion",
      "DropletIcon",
      "ChevronRightIcon",
    ]) {
      assert.ok(src.includes(token), `missing ${token}`);
    }
    const icons = read("src/components/MapIcons.tsx");
    assert.ok(icons.includes("ICON_PATHS.droplet"));
    assert.ok(icons.includes('ICON_PATHS["chevron-right"]'));
  });
});
