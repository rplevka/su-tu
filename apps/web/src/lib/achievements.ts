import type { I18nKey, Locale } from "@su-tu/shared";
import type { EarnedAchievement } from "./api";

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
