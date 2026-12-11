import type { I18nKey, Locale } from "@su-tu/shared";

export type RuleExample = {
  elevation: number;
  difficulty: number;
  value: number;
  firstFinder: number;
  rank10: number;
  regular: number;
  revisit: number;
};

type Translate = (
  key: I18nKey,
  params?: Record<string, string | number>,
) => string;

/**
 * Python round is half-even, and the API scores with Python round. Match it so
 * rulebook examples never differ from awarded points on a .5 boundary.
 */
function roundLikePython(value: number): number {
  const floor = Math.floor(value);
  const diff = value - floor;
  if (Math.abs(diff - 0.5) < 1e-9) {
    return floor % 2 === 0 ? floor : floor + 1;
  }
  return Math.round(value);
}

/** Bounded elevation multiplier from the scoring spec. */
export function elevationDifficulty(elevationM: number): number {
  if (!Number.isFinite(elevationM) || elevationM <= 0) return 1;
  return Math.min(2, 1 + elevationM / (elevationM + 1000));
}

/** Worked examples computed from the live base points and revisit percent. */
export function buildRuleExamples(
  basePoints: number,
  revisitPct: number,
): RuleExample[] {
  const base = Number.isFinite(basePoints) ? basePoints : 100;
  const pct = Number.isFinite(revisitPct) ? revisitPct : 25;
  return [200, 1400].map((elevation) => {
    const difficulty = elevationDifficulty(elevation);
    const value = roundLikePython(base * difficulty);
    return {
      elevation,
      difficulty,
      value,
      firstFinder: value + roundLikePython(value),
      rank10: value + roundLikePython(value * 0.1),
      regular: value,
      revisit: roundLikePython((value * pct) / 100),
    };
  });
}

/** Format an ISO cooldown date in the active locale, never as a raw ISO string. */
export function formatCooldownDate(iso: string, locale: Locale): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(locale === "cs" ? "cs-CZ" : "en-GB", {
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** Localized revisit cooldown message for a 409 REVISIT_COOLDOWN response. */
export function cooldownMessage(
  error: { next_revisit_at?: string | null },
  translate: Translate,
  locale: Locale,
): string {
  const next = error.next_revisit_at;
  if (!next) return translate("detail.revisitCooldownNoDate");
  return translate("detail.revisitCooldown", {
    date: formatCooldownDate(next, locale),
  });
}
