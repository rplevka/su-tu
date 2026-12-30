import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchMyAchievements } from "../lib/api";
import {
  achievementDetail,
  achievementPercentLabel,
  achievementTitle,
  activityProgressLabel,
  podiumTitle,
} from "../lib/achievements";
import { cs, en, topAchievements, type I18nKey } from "@su-tu/shared";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../../..");
const read = (p: string) => fs.readFileSync(path.join(here, "..", p), "utf8");

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("achievement badge artwork", () => {
  it("ships unique SVG art for all river and honor badges", () => {
    const dir = path.join(root, "apps/web/public/badges");
    const files = fs.readdirSync(dir).filter((name) => name.endsWith(".svg")).sort();
    expect(files).toHaveLength(50);
    const riverKeys = [
      "vltava",
      "labe",
      "morava",
      "sazava",
      "ohre",
      "odra",
      "svratka",
      "becva",
      "luznice",
      "jihlava",
      "jizera",
      "berounka",
      "oslava",
      "svitava",
      "dyje",
      "ostravice",
      "otava",
      "litava",
      "hron",
      "vah",
      "hornad",
      "torysa",
      "topla",
      "poprad",
      "turiec",
      "nitra",
      "slana",
      "rimava",
      "kysuca",
      "laborec",
      "slatina",
      "hnilec",
    ];
    for (const key of riverKeys) {
      expect(files).toContain(`river-${key}.svg`);
    }
    expect(files).toEqual(
      expect.arrayContaining([
        "podium-bronze.svg",
        "podium-gold.svg",
        "podium-silver.svg",
        "region-cz.svg",
        "region-sk.svg",
        "top-collector.svg",
      ]),
    );
    const hashes = new Set<string>();
    for (const file of files) {
      const text = fs.readFileSync(path.join(dir, file), "utf8");
      expect(text).toContain("<svg");
      expect(text).toContain('viewBox="0 0 512 512"');
      hashes.add(text);
    }
    expect(hashes.size).toBe(files.length);
  });
});

describe("achievement presentation helpers", () => {
  it("localizes top collector, regional honors, and podium medals", () => {
    const t = (key: I18nKey, params?: Record<string, string | number>) => {
      let value: string = en[key];
      for (const [k, v] of Object.entries(params ?? {})) {
        value = value.replaceAll(`{${k}}`, String(v));
      }
      return value;
    };
    expect(
      achievementTitle(
        {
          key: "top_collector",
          kind: "top_collector",
          name: "Top collector",
          name_en: "Top collector",
          image_url: "/badges/top-collector.svg",
          points: 1200,
        },
        "en",
        t,
      ),
    ).toBe("Top collector");
    expect(
      achievementDetail(
        {
          key: "top_collector",
          kind: "top_collector",
          name: "Top collector",
          name_en: "Top collector",
          image_url: "/badges/top-collector.svg",
          points: 1200,
        },
        t,
      ),
    ).toContain("1200");
    expect(
      achievementTitle(
        {
          key: "region_top:CZ",
          kind: "region_top",
          name: "Česko",
          name_en: "Czechia",
          image_url: "/badges/region-cz.svg",
          region: "CZ",
          points: 900,
        },
        "cs",
        t,
      ),
    ).toContain("Česko");
    expect(podiumTitle(1, t)).toBe("First finder");
    expect(podiumTitle(2, t)).toBe("Second finder");
    expect(podiumTitle(3, t)).toBe("Third finder");
  });

  it("formats activity badge progress and rules by group and metric", () => {
    const t = (key: I18nKey, params?: Record<string, string | number>) => {
      let value: string = en[key];
      for (const [k, v] of Object.entries(params ?? {})) {
        value = value.replaceAll(`{${k}}`, String(v));
      }
      return value;
    };
    const base = {
      key: "visits_10",
      group_key: "visits",
      name: "Teploměr zahřátý",
      name_en: "GPS Warm-Up",
      image_url: "/badges/achievement-visits.svg",
      metric: "total_visits",
      value: 4,
      target: 10,
      earned: false,
      earned_pct: 8,
    };
    expect(activityProgressLabel(base, t)).toBe("4 / 10 visits");
    expect(achievementPercentLabel(8, false, t)).toBe("8% of users achieved this");
    expect(achievementPercentLabel(10, true, t)).toBe(
      "You're among the 10% of users who earned this",
    );
    expect(
      activityProgressLabel(
        {
          ...base,
          key: "visits_10",
          earned: true,
          value: 10,
        },
        t,
      ),
    ).toBe("Completed");
    expect(
      activityProgressLabel(
        {
          ...base,
          key: "fun_weekend",
          group_key: "fun",
          metric: "weekend_visit",
          value: 0,
          target: 1,
        },
        t,
      ),
    ).toBe("Visit on a Saturday or Sunday");
    expect(
      activityProgressLabel(
        {
          ...base,
          key: "weekly_streak_4",
          group_key: "weekly_streak",
          metric: "weekly_streak",
          value: 2,
          target: 4,
        },
        t,
      ),
    ).toBe("2 / 4 weeks");
  });
});

describe("achievements profile surface", () => {
  it("loads achievements from the API and renders the card on profile", () => {
    const profile = read("routes/ProfilePage.tsx");
    const api = read("lib/api.ts");
    expect(api).toContain("/achievements/me");
    expect(api).toContain("fetchMyAchievements");
    expect(profile).toContain("fetchMyAchievements");
    expect(profile).toContain("achievements-card");
    expect(profile).toContain("achievements-activity");
    expect(profile).toContain("achievements-rivers");
    expect(profile).toContain("achievements-honors");
    expect(profile).toContain("achievements-river-");
    expect(profile).toContain("achievement-activity-");
    expect(profile).toContain("achievements-show-more-rivers");
    expect(profile).toContain("achievements-show-more-activity");
    expect(profile).toContain("showAllRivers");
    expect(profile).toContain("showAllActivity");
    expect(profile).toContain("ACHIEVEMENT_COLLAPSED_LIMIT = 10");
    expect(profile).toContain("topAchievements(activeRivers, ACHIEVEMENT_COLLAPSED_LIMIT)");
    expect(profile).toContain("topAchievements(activeActivities, ACHIEVEMENT_COLLAPSED_LIMIT)");
    expect(profile).toContain("const hiddenRiverCount = rivers.length - collapsedRivers.length;");
    expect(profile).toContain(
      "const hiddenActivityCount = activities.length - collapsedActivities.length;",
    );
    expect(profile).toContain("activityProgressLabel");
    expect(profile).toContain("activity.description");
    expect(profile).toContain("activity.description_en");
    expect(profile).toContain("earned_pct");
    expect(profile).toContain("sortAchievementsByCompletion");
    expect(profile).toContain("achievementPercentLabel");
    expect(profile).toContain("river.earned_pct");
    expect(profile).toContain("image_url");
    expect(profile).toContain("landmark");
    expect(profile).toContain("river.earned");
    expect(profile).toContain("achievements.summary");
    expect(profile).toContain("achievements.showMore");
    expect(profile).toContain("achievements.showLess");
    expect(profile.indexOf("achievements-card")).toBeGreaterThan(
      profile.indexOf("profile-points-card"),
    );
    expect(profile.indexOf("achievements-card")).toBeLessThan(profile.indexOf("stats-card"));
  });

  it("caps default achievements grids to ten most completed items", () => {
    expect(topAchievements([1, 2, 3], 2)).toEqual([1, 2]);
    expect(topAchievements(Array.from({ length: 14 }, (_, i) => i))).toHaveLength(10);
    expect(topAchievements([1, 2], 10)).toEqual([1, 2]);
    expect(topAchievements([1, 2], 0)).toEqual([]);
    const profile = read("routes/ProfilePage.tsx");
    expect(profile).toContain("ACHIEVEMENT_COLLAPSED_LIMIT = 10");
    expect(profile).toContain("topAchievements(activeRivers, ACHIEVEMENT_COLLAPSED_LIMIT)");
    expect(profile).toContain("topAchievements(activeActivities, ACHIEVEMENT_COLLAPSED_LIMIT)");
  });

  it("fetches the authenticated achievements endpoint", async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: unknown) => {
        calls.push(String(url));
        return new Response(
          JSON.stringify({
            earned: [],
            rivers: [],
            activities: [],
            summary: {
              total_earned: 0,
              river_badges: 0,
              rivers_completed: 0,
              rivers_total: 32,
              podium_badges: 0,
              top_collector: false,
              region_top: [],
            },
          }),
          { status: 200 },
        );
      }),
    );
    const result = await fetchMyAchievements();
    expect(result.summary.rivers_total).toBe(32);
    expect(calls[0]).toContain("/achievements/me");
  });

  it("has English and Czech labels for the achievements card", () => {
    const rules = read("routes/RulesPage.tsx");
    expect(rules).toContain("rules-achievements");
    expect(rules).toContain("rules.achievementsTitle");
    const keys = [
      "achievements.title",
      "achievements.hint",
      "achievements.summary",
      "achievements.honors",
      "achievements.activity",
      "achievements.rivers",
      "achievements.emptyRivers",
      "achievements.emptyActivity",
      "achievements.showAll",
      "achievements.showMore",
      "achievements.showLess",
      "achievements.completed",
      "achievements.progress",
      "achievements.unit.generic",
      "achievements.unit.places",
      "achievements.unit.visits",
      "achievements.unit.finds",
      "achievements.unit.springs",
      "achievements.unit.confluences",
      "achievements.unit.countries",
      "achievements.unit.weeks",
      "achievements.unit.days",
      "achievements.unit.seasons",
      "achievements.unit.monthly",
      "achievements.rule.weekendVisit",
      "achievements.rule.earlyVisit",
      "achievements.rule.fourSeasons",
      "achievements.percentAchieved",
      "achievements.percentYouEarned",
      "achievements.emptyHonors",
      "achievements.topCollector",
      "achievements.topCollectorDetail",
      "achievements.regionTop",
      "achievements.regionTopDetail",
      "achievements.firstFinder",
      "achievements.secondFinder",
      "achievements.thirdFinder",
      "achievements.loadFailed",
    ] as const;
    for (const key of keys) {
      expect(en[key]).toBeTruthy();
      expect(cs[key]).toBeTruthy();
    }
  });
});
