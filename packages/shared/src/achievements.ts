export type AchievementSortable = {
  earned?: boolean;
  earned_pct?: number;
};

/** Completion ratio clamped to the 0..1 progress range. */
export function achievementCompletionRatio(value: number, target: number): number {
  if (!Number.isFinite(value) || !Number.isFinite(target) || target <= 0) return 0;
  return Math.max(0, Math.min(1, value / target));
}

/**
 * Cap a pre-sorted achievement list for the collapsed profile view while
 * preserving order and supporting an explicit Show more expansion.
 */
export function topAchievements<T>(items: readonly T[], limit = 10): T[] {
  const count = Number.isFinite(limit) ? Math.max(0, Math.trunc(limit)) : 0;
  return items.slice(0, count);
}

/**
 * Shared profile ordering for river and activity badges: highest completion
 * ratio first, earned badges ahead of unfinished ones on ties, then higher
 * earner percentage, preserving server order for exact ties.
 */
export function sortAchievementsByCompletion<T extends AchievementSortable>(
  items: readonly T[],
  progress: (item: T) => { value: number; target: number },
): T[] {
  return [...items].sort((a, b) => {
    const pa = progress(a);
    const pb = progress(b);
    const ratioDiff =
      achievementCompletionRatio(pb.value, pb.target) -
      achievementCompletionRatio(pa.value, pa.target);
    if (ratioDiff !== 0) return ratioDiff;
    if (Boolean(a.earned) !== Boolean(b.earned)) return a.earned ? -1 : 1;
    return (b.earned_pct ?? 0) - (a.earned_pct ?? 0);
  });
}
