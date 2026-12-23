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
      "achievements-honors-empty",
      "achievementTitle",
      "achievementDetail",
      "assetUrl",
      "achievements.progress",
      "achievements.completed",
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
