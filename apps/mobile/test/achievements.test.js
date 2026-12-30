import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");

describe("mobile achievement badges", () => {
  it("fetches achievements and resolves badge artwork URLs", () => {
    const src = read("src/lib/api.ts");
    assert.ok(src.includes("fetchMyAchievements"));
    assert.ok(src.includes("/achievements/me"));
    assert.ok(src.includes("AchievementsMeResponse"));
    assert.ok(src.includes("assetUrl"));
    assert.ok(src.includes("/api/v1"));
  });

  it("profile renders river progress and collector honors", () => {
    const src = read("src/App.tsx");
    for (const token of [
      "profile-achievements-card",
      "fetchMyAchievements",
      "achievement-river-",
      "achievement-activity-",
      "achievements-honors-empty",
      "achievements.activity",
      "achievements.showMore",
      "achievements.showLess",
      "showAllRivers",
      "showAllActivity",
      "ACHIEVEMENT_COLLAPSED_LIMIT = 10",
      "topAchievements(activeRivers, ACHIEVEMENT_COLLAPSED_LIMIT)",
      "topAchievements(activeActivities, ACHIEVEMENT_COLLAPSED_LIMIT)",
      "activityProgressLabel",
      "achievementTitle",
      "achievementDetail",
      "activity.description",
      "activity.description_en",
      "earned_pct",
      "achievements.percentAchieved",
      "achievements.percentYouEarned",
      "assetUrl",
      "achievements.progress",
      "achievements.completed",
      "sortAchievementsByCompletion",
    ]) {
      assert.ok(src.includes(token), `missing ${token}`);
    }
    assert.ok(
      src.indexOf('testID="profile-achievements-card"') >
        src.indexOf('testID="profile-points-card"'),
    );
    assert.ok(
      src.indexOf('testID="profile-achievements-card"') <
        src.indexOf('testID="leaderboard-top"'),
    );
  });

  it("caps collapsed achievement grids to ten items", async () => {
    const helpers = await import("../../../packages/shared/src/achievements.ts");
    assert.deepEqual(helpers.topAchievements([1, 2, 3], 2), [1, 2]);
    assert.equal(helpers.topAchievements(Array.from({ length: 14 }, (_, i) => i)).length, 10);
    assert.deepEqual(helpers.topAchievements([1, 2], 10), [1, 2]);
    assert.deepEqual(helpers.topAchievements([1, 2], 0), []);
  });

  it("renders remote badge artwork as SVG, not raster Image", () => {
    const src = read("src/App.tsx");
    assert.ok(src.includes('import { SvgUri } from "react-native-svg"'), "missing SvgUri import");
    assert.ok(src.includes("<SvgUri"), "badge artwork must use SvgUri");
    assert.ok(src.includes("uri={assetUrl(badge.image_url)}"), "honor badge must load SVG URL");
    assert.ok(src.includes("uri={assetUrl(river.image_url)}"), "river badge must load SVG URL");
    assert.ok(
      src.includes("uri={assetUrl(activity.image_url)}"),
      "activity badge must load SVG URL",
    );
    assert.ok(
      !/source=\{\{\s*uri:\s*assetUrl\((?:badge|river)\.image_url\)/.test(src),
      "badge artwork must not use Image with an SVG URL",
    );
  });

  it("loads achievements with points and board while gated to profile", () => {
    const src = read("src/App.tsx");
    assert.ok(src.includes("async function loadAchievements"));
    assert.ok(src.includes("loadAchievements();"));
    assert.ok(
      /\[\s*activeTab,\s*visitsUnauthorized,\s*pointsRefresh\s*\]/.test(src),
      "achievements must refresh with the profile gamification effect",
    );
  });
});
