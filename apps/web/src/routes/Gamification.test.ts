import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  fetchLeaderboard,
  fetchMyLeaderboard,
  fetchMyPoints,
  postVisit,
  VisitApiError,
} from "../lib/api";
import { buildRuleExamples } from "../lib/gamification";
import { cooldownMessage } from "../lib/gamification";
import { t as sharedTranslate } from "@su-tu/shared";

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

  it("links leaderboard and rules from the map settings sheet and about page", () => {
    const map = read("routes/MapPage.tsx");
    const settings = read("components/SettingsSheet.tsx");
    expect(map).toContain("SettingsSheet");
    expect(settings).toContain('to="/leaderboard"');
    expect(settings).toContain('to="/rules"');
    expect(settings).toContain("nav.leaderboard");
    expect(settings).toContain("nav.rules");
    const app = read("App.tsx");
    expect(app).toContain('path="/leaderboard"');
    expect(app).toContain('path="/rules"');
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
    expect(src).toContain("buildRuleExamples");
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
    expect(src).toContain("pointsValue");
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

describe("rules examples follow the live category config", () => {
  it("keeps the documented default numbers at base 100 and 25 percent", () => {
    const rows = buildRuleExamples(100, 25);
    expect(rows.map((r) => r.value)).toEqual([117, 158]);
    expect(rows.map((r) => r.firstFinder)).toEqual([234, 316]);
    expect(rows.map((r) => r.rank10)).toEqual([129, 174]);
    expect(rows.map((r) => r.revisit)).toEqual([29, 40]);
  });

  it("recomputes values from a non-default base and revisit percent", () => {
    const rows = buildRuleExamples(200, 50);
    expect(rows.map((r) => r.value)).toEqual([233, 317]);
    expect(rows.map((r) => r.firstFinder)).toEqual([466, 634]);
    expect(rows.map((r) => r.rank10)).toEqual([256, 349]);
    // Python round is half-even, so 116.5 and 158.5 round down to even.
    expect(rows.map((r) => r.revisit)).toEqual([116, 158]);
    expect(rows[0].firstFinder).not.toBe(234);
    expect(rows[0].revisit).not.toBe(29);
  });

  it("renders the computed examples instead of hardcoded numbers", () => {
    const src = read("routes/RulesPage.tsx");
    expect(src).toContain("buildRuleExamples");
    expect(src).toContain("example.value");
    expect(src).toContain("example.firstFinder");
    expect(src).toContain("example.revisit");
    expect(src).not.toContain("<td>234</td>");
    expect(src).not.toContain("117 + 117");
  });
});

describe("revisit cooldown error", () => {
  it("carries next_revisit_at and renders a localized formatted date", async () => {
    const next = "2027-01-09T20:00:00Z";
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              type: "https://su-tu.cz/errors/revisit_cooldown",
              title: "Revisit cooldown",
              detail: `This POI can be revisited on ${next}.`,
              code: "REVISIT_COOLDOWN",
              next_revisit_at: next,
            }),
            { status: 409 },
          ),
      ),
    );

    let caught: VisitApiError | null = null;
    try {
      await postVisit({
        poi_id: 1,
        lat: 50.1,
        lon: 14.4,
        accuracy: 10,
        timestamp: "2026-12-11T00:00:00Z",
        client_uuid: "uuid-cooldown-test",
      });
    } catch (e) {
      caught = e as VisitApiError;
    }

    expect(caught).toBeInstanceOf(VisitApiError);
    expect(caught?.status).toBe(409);
    expect(caught?.code).toBe("REVISIT_COOLDOWN");
    expect(caught?.next_revisit_at).toBe(next);

    const csMsg = cooldownMessage(
      caught!,
      (key, params) => sharedTranslate("cs", key, params),
      "cs",
    );
    const enMsg = cooldownMessage(
      caught!,
      (key, params) => sharedTranslate("en", key, params),
      "en",
    );

    expect(csMsg).toContain("2027");
    expect(csMsg).not.toContain("T20:00");
    expect(csMsg).not.toContain("This POI can be revisited");
    expect(enMsg).toContain("2027");
    expect(enMsg).not.toBe(csMsg);
  });

  it("falls back to a localized message when the server omits the date", () => {
    const error = new VisitApiError(409, {
      code: "REVISIT_COOLDOWN",
      type: "https://su-tu.cz/errors/revisit_cooldown",
      title: "Revisit cooldown",
      detail: "This POI can be revisited later.",
      next_revisit_at: null,
    });
    const csMsg = cooldownMessage(
      error,
      (key, params) => sharedTranslate("cs", key, params),
      "cs",
    );
    expect(csMsg).not.toContain("This POI");
    expect(csMsg.length).toBeGreaterThan(0);
  });
});
