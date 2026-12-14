import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const sharedRoot = path.resolve(root, "../../packages/shared/src/i18n");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
const readShared = (p) => fs.readFileSync(path.join(sharedRoot, p), "utf8");

describe("mobile gamification API helpers", () => {
  it("has leaderboard and points API helpers", () => {
    const src = read("src/lib/api.ts");
    assert.ok(src.includes("fetchLeaderboard"));
    assert.ok(src.includes("fetchMyLeaderboard"));
    assert.ok(src.includes("fetchMyPoints"));
  });

  it("hits the same endpoints as web with the same query params", () => {
    const src = read("src/lib/api.ts");
    assert.ok(src.includes("/leaderboard?"), "fetchLeaderboard must call /leaderboard");
    assert.ok(src.includes("/leaderboard/me?"), "fetchMyLeaderboard must call /leaderboard/me");
    assert.ok(src.includes("/points/me"), "fetchMyPoints must call /points/me");
    for (const field of [
      "rank",
      "user_id",
      "display_name",
      "points",
      "poi_count",
      "first_finds",
    ]) {
      assert.ok(src.includes(field), `missing leaderboard item field ${field}`);
    }
    assert.ok(src.includes('q.set("period"'), "period must default through the query builder");
    assert.ok(src.includes("limit"), "leaderboard must accept a limit");
    assert.ok(src.includes("offset"), "points history must accept an offset");
  });

  it("extends the visit response with points and cooldown fields", () => {
    const src = read("src/lib/api.ts");
    for (const field of [
      "visit_rank",
      "points_awarded",
      "points_breakdown",
      "total_points",
      "next_revisit_at",
      "revisit_capped",
    ]) {
      assert.ok(src.includes(field), `missing VisitSuccess field ${field}`);
    }
    assert.ok(
      src.includes("this.next_revisit_at"),
      "VisitApiError must carry the top-level next_revisit_at",
    );
  });
});

describe("mobile profile points card and leaderboard", () => {
  it("profile has points rank and top list", () => {
    const src = read("src/App.tsx");
    assert.ok(src.includes("profile-points"));
    assert.ok(src.includes("profile-rank"));
    assert.ok(src.includes("leaderboard-top"));
  });

  it("loads the current row and the top 10 only on the profile tab when logged in", () => {
    const src = read("src/App.tsx");
    assert.ok(src.includes("fetchMyLeaderboard"), "missing fetchMyLeaderboard");
    assert.ok(src.includes("fetchLeaderboard"), "missing fetchLeaderboard");
    assert.ok(src.includes("limit: 10"), "top list must request 10 rows");
    assert.ok(
      src.includes('activeTab !== "profile"') || src.includes('activeTab === "profile"'),
      "leaderboard load must stay gated to the profile tab",
    );
    assert.ok(src.includes("visitsUnauthorized"), "leaderboard load must respect auth state");
    assert.ok(src.includes("LeaderboardItem"), "missing LeaderboardItem typing");
  });

  it("highlights the current user row and shows points plus rank", () => {
    const src = read("src/App.tsx");
    assert.ok(src.includes("leaderboard-row-"), "missing per-row test id");
    assert.ok(
      src.includes("item.user_id === myUserId") || src.includes("myUserId === item.user_id"),
      "current user row must be detected by user_id",
    );
    assert.ok(src.includes("leaderboard-row--me"), "current user row must be styled");
    assert.ok(src.includes("profile.rank"), "rank label must come from i18n");
    assert.ok(src.includes("profile.unranked"), "null rank must render as unranked");
    assert.ok(src.includes('t("profile.points")'), "points label must come from i18n");
  });

  it("renders points and rank outside the stats success and error branch", () => {
    const src = read("src/App.tsx");
    const pointsIdx = src.indexOf('testID="profile-points-card"');
    assert.ok(pointsIdx >= 0, "missing profile-points-card");
    const leaderboardIdx = src.indexOf('testID="leaderboard-top"');
    assert.ok(leaderboardIdx >= 0, "missing leaderboard-top");
    // lastIndexOf lands on the stats fallback branch, the final arm of the
    // ternary. Anything after it renders even when fetchStats failed.
    const statsFallbackIdx = src.lastIndexOf('testID="stats-loading"');
    assert.ok(statsFallbackIdx >= 0, "missing stats fallback branch");
    assert.ok(
      pointsIdx > statsFallbackIdx,
      "points card must render after the stats conditional, not inside it",
    );
    assert.ok(
      leaderboardIdx > statsFallbackIdx,
      "leaderboard must render after the stats conditional, not inside it",
    );
  });

  it("loads the personal row and the board independently with separate errors", () => {
    const src = read("src/App.tsx");
    assert.ok(src.includes("async function loadPoints"), "missing points loader");
    assert.ok(src.includes("async function loadBoard"), "missing board loader");
    assert.ok(src.includes("boardError"), "missing board-specific error state");
    assert.ok(src.includes('testID="leaderboard-error"'), "missing board error view");
    assert.ok(
      src.includes('t("leaderboard.loadFailed"'),
      "board errors must use leaderboard.loadFailed",
    );
    assert.ok(src.includes('testID="points-error"'), "points card keeps its own error");
    assert.ok(
      src.includes("setBoardError"),
      "board failure must not clear the personal row",
    );
  });

  it("refreshes points after collect and after undo while profile stays active", () => {
    const src = read("src/App.tsx");
    assert.ok(src.includes("pointsRefresh"), "missing points refresh counter");
    const bumps = (src.match(/setPointsRefresh/g) ?? []).length;
    assert.ok(bumps >= 2, "collect and undo must both bump the refresh counter");
    assert.ok(
      /\[\s*activeTab,\s*visitsUnauthorized,\s*pointsRefresh\s*\]/.test(src),
      "refresh counter must be in the leaderboard effect deps",
    );
  });

  it("keeps the existing stats flow intact", () => {
    const src = read("src/App.tsx");
    assert.ok(src.includes("fetchStats"), "fetchStats flow must stay");
    assert.ok(src.includes("stats-card"), "stats-card must stay");
    assert.ok(src.includes('activeTab !== "profile"'), "stats fetch stays gated");
  });
});

describe("mobile collect points and cooldown", () => {
  it("collect shows points and cooldown", () => {
    const src = read("src/screens/MapScreen.tsx");
    assert.ok(src.includes("points_awarded"));
    assert.ok(src.includes("REVISIT_COOLDOWN"));
    assert.ok(src.includes("next_revisit_at"));
  });

  it("shows the POI points value before collecting", () => {
    const src = read("src/screens/MapScreen.tsx");
    assert.ok(src.includes("points_value"), "selected POI points_value must be read");
    assert.ok(src.includes("points-value"), "missing points-value test id");
    assert.ok(src.includes("detail.pointsValue"), "points value label must come from i18n");
  });

  it("renders awarded points, visit rank, and the discovery note", () => {
    const src = read("src/screens/MapScreen.tsx");
    assert.ok(src.includes("visitResult"), "visit result state must be kept");
    assert.ok(src.includes("visit-points"), "missing visit-points test id");
    assert.ok(src.includes("visit-rank"), "missing visit-rank test id");
    assert.ok(src.includes("detail.visitPoints"), "missing points award label");
    assert.ok(src.includes("detail.visitRank"), "missing visit rank label");
    assert.ok(src.includes("detail.firstFinder"), "missing first finder note");
    assert.ok(src.includes("detail.topTen"), "missing top 10 note");
    assert.ok(src.includes("detail.regularFinder"), "missing regular note");
    assert.ok(src.includes("detail.revisitNote"), "missing revisit note");
    assert.ok(src.includes("detail.revisitCapped"), "missing revisit cap note");
  });

  it("never prints +0 points when the award field is absent", () => {
    const src = read("src/screens/MapScreen.tsx");
    assert.ok(
      !src.includes("points_awarded ?? 0"),
      "absent points_awarded must not render as +0 points",
    );
    assert.ok(
      src.includes("points_awarded != null"),
      "points line must be guarded on points_awarded != null",
    );
  });

  it("localizes the cooldown date instead of dumping the server detail", () => {
    const src = read("src/screens/MapScreen.tsx");
    assert.ok(src.includes("formatCooldownDate"), "missing localized date helper");
    assert.ok(src.includes("cs-CZ"), "Czech cooldown date must use cs-CZ");
    assert.ok(src.includes("en-GB"), "English cooldown date must use en-GB");
    assert.ok(src.includes("detail.revisitCooldown"), "missing localized cooldown label");
    assert.ok(
      src.includes("detail.revisitCooldownNoDate"),
      "missing cooldown fallback without a date",
    );
    assert.ok(src.includes("next-revisit"), "missing next-revisit test id");
  });
});

describe("gamification mobile i18n keys", () => {
  const en = readShared("en.ts");
  const cs = readShared("cs.ts");
  const keys = [
    "detail.pointsValue",
    "detail.visitPoints",
    "detail.visitRank",
    "detail.firstFinder",
    "detail.topTen",
    "detail.regularFinder",
    "detail.revisitNote",
    "detail.nextRevisit",
    "detail.revisitCapped",
    "detail.revisitCooldown",
    "detail.revisitCooldownNoDate",
    "profile.points",
    "profile.rank",
    "profile.unranked",
    "profile.pointsHint",
    "profile.pointsFailed",
    "profile.poiCount",
    "profile.firstFinds",
    "profile.leaderboardTop",
    "profile.you",
    "leaderboard.empty",
    "nav.leaderboard",
  ];

  it("has every mobile gamification key in Czech and English", () => {
    for (const key of keys) {
      assert.ok(en.includes(`"${key}"`), `missing en key ${key}`);
      assert.ok(cs.includes(`"${key}"`), `missing cs key ${key}`);
    }
  });

  it("keeps the points, rank, and date placeholders", () => {
    for (const src of [en, cs]) {
      assert.ok(src.includes("{points}"), "points placeholder missing");
      assert.ok(src.includes("{rank}"), "rank placeholder missing");
      assert.ok(src.includes("{date}"), "date placeholder missing");
    }
  });

  it("uses no em dash in the gamification copy", () => {
    for (const src of [en, cs]) {
      assert.ok(!src.includes("\u2014"), "em dash in i18n copy");
    }
  });
});
