import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  fetchLeaderboard,
  fetchMyLeaderboard,
  fetchMyPoints,
} from "../lib/api";

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (p: string) => fs.readFileSync(path.join(here, "..", p), "utf8");

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("gamification web routes", () => {
  it("has leaderboard and rules routes", () => {
    const app = read("App.tsx");
    expect(app).toContain("/leaderboard");
    expect(app).toContain("/rules");
    expect(read("routes/LeaderboardPage.tsx")).toContain("leaderboard-page");
    expect(read("routes/RulesPage.tsx")).toContain("rules-page");
  });

  it("links leaderboard and rules from the map header and about page", () => {
    const map = read("routes/MapPage.tsx");
    expect(map).toContain('to="/leaderboard"');
    expect(map).toContain('to="/rules"');
    expect(map).toContain("nav.leaderboard");
    expect(map).toContain("nav.rules");
    const app = read("App.tsx");
    expect(app).toContain('to="/leaderboard"');
    expect(app).toContain('to="/rules"');
  });
});

describe("gamification leaderboard page", () => {
  it("has period and category filters plus the ranked table", () => {
    const src = read("routes/LeaderboardPage.tsx");
    for (const id of [
      "leaderboard-page",
      "leaderboard-period",
      "leaderboard-category",
      "leaderboard-list",
      "leaderboard-row-",
    ]) {
      expect(src).toContain(id);
    }
    expect(src).toContain('value="all"');
    expect(src).toContain('value="year"');
    expect(src).toContain('value="month"');
    expect(src).toContain("useCategories");
    expect(src).toContain("display_name");
    expect(src).toContain("poi_count");
    expect(src).toContain("first_finds");
    expect(src).toContain("useLeaderboard");
    expect(src).toContain("fetchMyLeaderboard");
    expect(src).toContain("leaderboard-row--me");
  });

  it("exposes a reusable leaderboard hook with a stable query key", () => {
    const hook = read("hooks/useLeaderboard.ts");
    expect(hook).toContain("useQuery");
    expect(hook).toContain("fetchLeaderboard");
    expect(hook).toContain("queryKey");
    expect(hook).toContain("leaderboard");
  });
});

describe("gamification rules page", () => {
  it("explains base points, the elevation curve, and the Strahler fallback", () => {
    const src = read("routes/RulesPage.tsx");
    expect(src).toContain("rules-page");
    expect(src).toContain("1 + elevation_m / (elevation_m + 1000)");
    expect(src).toContain("min(1.6, 1 + 0.08 * (strahler_order - 1))");
    expect(src).toContain("rules-elevation-table");
    expect(src).toContain("0 m");
    expect(src).toContain("500 m");
    expect(src).toContain("1000 m");
    expect(src).toContain("2000 m");
    expect(src).toContain("4000 m");
    expect(src).toContain("8000 m");
  });

  it("explains the discovery bonus table and regular awards", () => {
    const src = read("routes/RulesPage.tsx");
    expect(src).toContain("rules-discovery-table");
    expect(src).toContain("110 - 10 * rank");
    expect(src).toContain("+100%");
    expect(src).toContain("+10%");
    expect(src).toContain("rules.discoveryAfter");
  });

  it("explains cooldown, yearly cap, ranking order, and worked examples", () => {
    const src = read("routes/RulesPage.tsx");
    expect(src).toContain("rules-revisit");
    expect(src).toContain("rules-ranking");
    expect(src).toContain("rules-examples");
    expect(src).toContain("points desc");
    expect(src).toContain("user_id asc");
    expect(src).toContain("234");
    expect(src).toContain("316");
    expect(src).toContain("29");
    expect(src).toContain("40");
    expect(src).toContain("useCategories");
    expect(src).toContain("base_points");
    expect(src).toContain("revisit_cooldown_days");
    expect(src).toContain("revisit_points_pct");
    expect(src).toContain("max_paid_revisits_per_year");
  });
});

describe("gamification profile points card", () => {
  it("profile shows points and rank before stats", () => {
    const src = read("routes/ProfilePage.tsx");
    expect(src).toContain("profile-points");
    expect(src).toContain("profile-rank");
    expect(src).toContain("profile-points-card");
    expect(src).toContain("fetchMyLeaderboard");
    expect(src).toContain("useQuery");
    expect(src.indexOf("profile-points-card")).toBeLessThan(src.indexOf("stats-card"));
  });

  it("profile shows poi count and first finds", () => {
    const src = read("routes/ProfilePage.tsx");
    expect(src).toContain("profile-poi-count");
    expect(src).toContain("profile-first-finds");
    expect(src).toContain("poi_count");
    expect(src).toContain("first_finds");
  });
});

describe("gamification bottom sheet", () => {
  it("bottom sheet shows points value and revisit date", () => {
    const src = read("components/BottomSheet.tsx");
    expect(src).toContain("points-value");
    expect(src).toContain("next-revisit");
    expect(src).toContain("points_value");
    expect(src).toContain("next_revisit_at");
  });

  it("shows awarded points plus rank note plus cooldown info after a visit", () => {
    const src = read("components/BottomSheet.tsx");
    expect(src).toContain("points_awarded");
    expect(src).toContain("visit_rank");
    expect(src).toContain("visit-points");
    expect(src).toContain("visit-rank");
    expect(src).toContain("detail.firstFinder");
    expect(src).toContain("detail.topTen");
    expect(src).toContain("revisit_capped");
    expect(src).toContain("detail.revisitCapped");
  });

  it("types the visit response gamification fields in the api client", () => {
    const src = read("lib/api.ts");
    expect(src).toContain("visit_rank");
    expect(src).toContain("points_awarded");
    expect(src).toContain("points_breakdown");
    expect(src).toContain("total_points");
    expect(src).toContain("next_revisit_at");
    expect(src).toContain("revisit_capped");
  });
});

describe("gamification admin category config", () => {
  it("admin category config has gamification fields", () => {
    const src = read("routes/AdminPage.tsx");
    expect(src).toContain("category-base-points");
    expect(src).toContain("category-cooldown-days");
    expect(src).toContain("category-revisit-pct");
    expect(src).toContain("category-revisit-cap");
  });

  it("loads and patches the gamification config values", () => {
    const src = read("routes/AdminPage.tsx");
    expect(src).toContain("catBasePoints");
    expect(src).toContain("catCooldownDays");
    expect(src).toContain("catRevisitPct");
    expect(src).toContain("catRevisitCap");
    expect(src).toContain('config["base_points"]');
    expect(src).toContain('config["revisit_cooldown_days"]');
    expect(src).toContain('config["revisit_points_pct"]');
    expect(src).toContain('config["max_paid_revisits_per_year"]');
  });
});

describe("gamification api client", () => {
  it("fetches leaderboard data", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            items: [],
            total: 0,
            limit: 50,
            offset: 0,
            period: "all",
            category: null,
          }),
          { status: 200 },
        ),
    );
    vi.stubGlobal("fetch", fetchMock);
    const board = await fetchLeaderboard({ period: "all" });
    await fetchMyLeaderboard();
    expect(board.period).toBe("all");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("builds leaderboard query params and reads my row", async () => {
    const urls: string[] = [];
    const fetchMock = vi.fn(async (url: unknown) => {
      const u = String(url);
      urls.push(u);
      if (u.includes("/leaderboard/me")) {
        return new Response(
          JSON.stringify({
            rank: null,
            user_id: 9,
            display_name: "Me",
            points: 0,
            poi_count: 0,
            first_finds: 0,
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          items: [],
          total: 0,
          limit: 12,
          offset: 0,
          period: "month",
          category: "pramen",
        }),
        { status: 200 },
      );
    });
    vi.stubGlobal("fetch", fetchMock);
    await fetchLeaderboard({ period: "month", category: "pramen", limit: 12 });
    const me = await fetchMyLeaderboard();
    expect(me.rank).toBeNull();
    expect(urls[0]).toContain("period=month");
    expect(urls[0]).toContain("category=pramen");
    expect(urls[0]).toContain("limit=12");
    expect(urls[1]).toContain("/leaderboard/me");
  });

  it("fetches the points history page", async () => {
    const fetchMock = vi.fn(
      async (_url: unknown) =>
        new Response(
          JSON.stringify({ items: [], total: 0, limit: 50, offset: 0 }),
          { status: 200 },
        ),
    );
    vi.stubGlobal("fetch", fetchMock);
    const points = await fetchMyPoints(50, 0);
    expect(points.total).toBe(0);
    const url = String(fetchMock.mock.calls[0]?.[0] ?? "");
    expect(url).toContain("/points/me");
    expect(url).toContain("limit=50");
  });
});

describe("gamification i18n", () => {
  const en = path.join(here, "..", "..", "..", "..", "packages", "shared", "src", "i18n", "en.ts");
  const cs = path.join(here, "..", "..", "..", "..", "packages", "shared", "src", "i18n", "cs.ts");

  it("has both Czech and English labels for the new UI", () => {
    const enSrc = fs.readFileSync(en, "utf8");
    const csSrc = fs.readFileSync(cs, "utf8");
    for (const key of [
      "nav.leaderboard",
      "nav.rules",
      "leaderboard.title",
      "leaderboard.periodAll",
      "leaderboard.categoryAll",
      "rules.title",
      "rules.elevationTitle",
      "rules.discoveryTitle",
      "rules.revisitTitle",
      "rules.rankingTitle",
      "rules.examplesTitle",
      "profile.points",
      "profile.rank",
      "profile.unranked",
      "profile.poiCount",
      "profile.firstFinds",
      "detail.pointsValue",
      "detail.visitPoints",
      "detail.firstFinder",
      "detail.topTen",
      "detail.nextRevisit",
      "detail.revisitCapped",
      "admin.basePoints",
      "admin.cooldownDays",
      "admin.revisitPct",
      "admin.revisitCap",
    ]) {
      expect(enSrc).toContain(`"${key}"`);
      expect(csSrc).toContain(`"${key}"`);
    }
  });
});
