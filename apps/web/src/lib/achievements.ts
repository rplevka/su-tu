import type { I18nKey, Locale } from "@su-tu/shared";
import type { ActivityAchievement, EarnedAchievement } from "./api";

export type Translate = (
  key: I18nKey,
  params?: Record<string, string | number>,
) => string;

export function podiumTitle(tier: number | null | undefined, t: Translate): string {
  if (tier === 1) return t("achievements.firstFinder");
  if (tier === 2) return t("achievements.secondFinder");
  return t("achievements.thirdFinder");
}

export function achievementTitle(
  badge: EarnedAchievement,
  locale: Locale,
  t: Translate,
): string {
  if (badge.kind === "top_collector") return t("achievements.topCollector");
  if (badge.kind === "region_top") {
    const region = locale === "cs" ? badge.name : badge.name_en;
    return t("achievements.regionTop", { region });
  }
  if (badge.kind === "poi_podium") return podiumTitle(badge.tier, t);
  return locale === "cs" ? badge.name : badge.name_en;
}

export function achievementDetail(badge: EarnedAchievement, t: Translate): string {
  if (badge.kind === "top_collector") {
    return t("achievements.topCollectorDetail", { points: badge.points ?? 0 });
  }
  if (badge.kind === "region_top") {
    return t("achievements.regionTopDetail", { points: badge.points ?? 0 });
  }
  if (badge.kind === "poi_podium") return badge.poi_name ?? badge.name;
  return badge.name;
}

const ACTIVITY_UNIT_KEYS: Record<string, I18nKey> = {
  unique_places: "achievements.unit.places",
  visits: "achievements.unit.visits",
  first_finder: "achievements.unit.finds",
  springs: "achievements.unit.springs",
  confluences: "achievements.unit.confluences",
  countries: "achievements.unit.countries",
  weekly_streak: "achievements.unit.weeks",
  daily_streak: "achievements.unit.days",
};

export function activityProgressLabel(
  activity: ActivityAchievement,
  t: Translate,
): string {
  if (activity.earned) return t("achievements.completed");
  if (activity.metric === "weekend_visit") return t("achievements.rule.weekendVisit");
  if (activity.metric === "early_visit") return t("achievements.rule.earlyVisit");
  const unitKey =
    activity.metric === "four_seasons"
      ? "achievements.unit.seasons"
      : activity.metric === "monthly_visits"
        ? "achievements.unit.monthly"
        : ACTIVITY_UNIT_KEYS[activity.group_key] ?? "achievements.unit.generic";
  return t(unitKey, { value: activity.value, target: activity.target });
}

export function achievementPercentLabel(
  pct: number,
  earned: boolean,
  t: Translate,
): string {
  return t(
    earned ? "achievements.percentYouEarned" : "achievements.percentAchieved",
    { pct },
  );
}
