import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const appPath = path.join(here, "..", "src", "App.tsx");
const app = fs.readFileSync(appPath, "utf8");

function styleBlock(name) {
  const start = app.indexOf(`  ${name}: {`);
  assert.ok(start >= 0, `missing style ${name}`);
  const end = app.indexOf("\n  },", start);
  assert.ok(end > start, `unterminated style ${name}`);
  return app.slice(start, end);
}

describe("mobile map load error layout stability", () => {
  it("renders the POI load error as an absolute overlay outside the map flow", () => {
    assert.ok(app.includes('style={styles.loadErrorOverlay}'));
    assert.ok(app.includes('testID="load-error"'));
    assert.ok(app.includes('testID="load-error-overlay"'));
    assert.ok(app.includes('t("map.loadFailed")'));
    const overlay = styleBlock("loadErrorOverlay");
    const bar = styleBlock("loadError");
    assert.ok(overlay.includes('position: "absolute"'));
    assert.ok(overlay.includes("zIndex:"));
    assert.ok(overlay.includes("left: 68"));
    assert.ok(overlay.includes("right: 68"));
    assert.ok(bar.includes('backgroundColor: "rgba(254,242,242'));
    assert.ok(bar.includes('borderRadius: 10'));
    const safeStart = app.indexOf("<SafeAreaView style={styles.safe}>");
    const contentStart = app.indexOf("<View style={styles.content}>", safeStart);
    const errorIdx = app.indexOf('testID="load-error"', safeStart);
    assert.ok(safeStart >= 0 && contentStart > safeStart && errorIdx > contentStart);
  });

  it("keeps the last load error visible while a new viewport request loads", () => {
    const loadStart = app.indexOf("const detailed = isDetailedViewport(bbox);");
    const timerIdx = app.indexOf("const timer = setTimeout", loadStart);
    assert.ok(loadStart >= 0 && timerIdx > loadStart);
    const beforeTimer = app.slice(loadStart, timerIdx);
    assert.ok(
      !beforeTimer.includes("setError(null)"),
      "must not clear the error banner when starting the next load",
    );
    const effectEnd = app.indexOf("}, [bbox, activeCategory]);", timerIdx);
    const loadBody = app.slice(timerIdx, effectEnd);
    const successIdx = loadBody.indexOf("setTruncated(total > features.length);");
    const clearIdx = loadBody.indexOf("setError(null);");
    assert.ok(successIdx >= 0 && clearIdx > successIdx, "clear the error only after a successful load");
    assert.ok(loadBody.includes("setError(e instanceof Error ? e.message"));
  });

  it("does not show raw server error strings in the top bar or list header", () => {
    const errorIdx = app.indexOf('testID="load-error"');
    const errorSlice = app.slice(errorIdx - 160, errorIdx + 220);
    assert.ok(errorSlice.includes('t("map.loadFailed")'));
    assert.ok(!errorSlice.includes("{error}"));
    const listSlice = app.slice(app.indexOf('testID="list-count"'), app.indexOf('testID="list-count"') + 300);
    assert.ok(listSlice.includes('t("map.loadFailed")'));
    assert.ok(!listSlice.includes("${error}"));
  });
});
