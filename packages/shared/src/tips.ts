const DEFAULT_TIP_COUNT = 5;

function clampTipIndex(current: number, count: number): number {
  const total = Math.max(1, Math.trunc(count));
  const value = Number.isFinite(current) ? Math.trunc(current) : 0;
  return Math.max(0, Math.min(total - 1, value));
}

/** Move one tip in the requested direction without wrapping past bounds. */
export function moveTipIndex(
  current: number,
  direction: -1 | 1,
  count = DEFAULT_TIP_COUNT,
): number {
  const total = Math.max(1, Math.trunc(count));
  return Math.max(0, Math.min(total - 1, clampTipIndex(current, total) + direction));
}

/** Numbered progress label such as `1/5` for a valid tip index. */
export function tipCounter(current: number, count = DEFAULT_TIP_COUNT): string {
  const total = Math.max(1, Math.trunc(count));
  return `${clampTipIndex(current, total) + 1}/${total}`;
}
