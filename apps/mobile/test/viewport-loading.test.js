import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { isDetailedViewport, loadAllPages } from "../src/lib/pagedPois.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const mobileRoot = path.resolve(here, "..");
const appPath = path.join(mobileRoot, "src", "App.tsx");

function read(p) {
  return fs.readFileSync(p, "utf-8");
}

describe("viewport detail policy", () => {
  it("treats a two degree box as detailed", () => {
    assert.equal(isDetailedViewport("13.0,49.0,15.0,51.0"), true);
  });

  it("treats a country box as wide", () => {
    assert.equal(isDetailedViewport("11.0,48.0,19.0,51.5"), false);
  });

  it("rejects missing or malformed boxes", () => {
    assert.equal(isDetailedViewport(null), false);
    assert.equal(isDetailedViewport(""), false);
    assert.equal(isDetailedViewport("1,2,3"), false);
    assert.equal(isDetailedViewport("a,b,c,d"), false);
  });
});

describe("progressive page updates", () => {
  it("emits each page before the final result", async () => {
    const updates = [];
    const rows = [
      { properties: { id: 1 } },
      { properties: { id: 2 } },
      { properties: { id: 3 } },
      { properties: { id: 4 } },
      { properties: { id: 5 } },
    ];
    const result = await loadAllPages(
      async (limit, offset) => ({
        features: rows.slice(offset, offset + limit),
        total: rows.length,
      }),
      {
        pageSize: 2,
        startOffset: 0,
        maxPages: 10,
        onPage: (features, total) => updates.push({ ids: features.map((f) => f.properties.id), total }),
      },
    );

    assert.deepEqual(updates, [
      { ids: [1, 2], total: 5 },
      { ids: [1, 2, 3, 4], total: 5 },
      { ids: [1, 2, 3, 4, 5], total: 5 },
    ]);
    assert.equal(result.features.length, 5);
  });

  it("stops paging when the caller cancels", async () => {
    let pages = 0;
    const result = await loadAllPages(
      async (limit, offset) => {
        pages += 1;
        return {
          features: [{ properties: { id: offset + 1 } }],
          total: 100,
        };
      },
      {
        pageSize: 1,
        startOffset: 0,
        maxPages: 100,
        shouldStop: () => pages >= 2,
      },
    );

    assert.equal(pages, 2);
    assert.equal(result.features.length, 2);
  });
});

describe("App viewport wiring", () => {
  it("loads the visible bbox and caps wide views", () => {
    const t = read(appPath);
    assert.ok(t.includes("isDetailedViewport"), "App must use the viewport policy");
    assert.ok(t.includes("maxPages"), "App must cap wide viewport paging");
    assert.ok(t.includes("bboxFromRegion"), "App must seed and use the visible bbox");
    assert.ok(!t.includes("effectiveBbox"), "App must not fall back to a global load");
  });

  it("does not swap partial pages into the map", () => {
    const t = read(appPath);
    assert.ok(!t.includes("onPage"), "App must not render partial page updates");
    assert.ok(!t.includes("loaded: pois.length"), "hint must not show changing counts");
  });

  it("keeps the zoom hint out of the map layout", () => {
    const t = read(appPath);
    assert.ok(t.includes("zoomHintOverlay"), "zoom hint must not change map height");
    assert.ok(t.includes('pointerEvents="none"'), "zoom hint must not take touches");
  });
});
