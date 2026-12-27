/**
 * Compass heading helpers and low-pass smoother for noisy magnetometer input.
 * Keeps small stationary jitter heavily filtered while opening the filter
 * quickly once a real turn accumulates enough error.
 */

export type HeadingSmootherOptions = {
  /** Time constant in seconds while the heading is steady. */
  slowTauSeconds?: number;
  /** Time constant in seconds once a real turn is detected. */
  fastTauSeconds?: number;
  /** Error in degrees above which the fast turn filter engages. */
  turnEnterDeg?: number;
  /** Error in degrees below which the filter returns to slow mode. */
  turnExitDeg?: number;
};

export type HeadingSmoother = {
  /** Feed a raw compass reading and get the smoothed unwrapped heading. */
  push: (rawDeg: number, atMs: number) => number;
  reset: () => void;
};

export function normalizeHeading(deg: number): number {
  if (!Number.isFinite(deg)) return 0;
  return ((deg % 360) + 360) % 360;
}

/** Signed shortest turn from fromDeg to toDeg in [-180, 180]. */
export function shortestHeadingDelta(fromDeg: number, toDeg: number): number {
  let delta = normalizeHeading(toDeg) - normalizeHeading(fromDeg);
  if (delta > 180) delta -= 360;
  if (delta < -180) delta += 360;
  return delta;
}

export function createHeadingSmoother(
  options: HeadingSmootherOptions = {},
): HeadingSmoother {
  const slowTau = options.slowTauSeconds ?? 1.2;
  const fastTau = options.fastTauSeconds ?? 0.12;
  const turnEnter = options.turnEnterDeg ?? 15;
  const turnExit = options.turnExitDeg ?? 4;

  let value: number | null = null;
  let lastAt: number | null = null;
  let fast = false;

  return {
    push(rawDeg: number, atMs: number): number {
      if (!Number.isFinite(rawDeg)) {
        return value ?? 0;
      }
      const raw = normalizeHeading(rawDeg);
      if (value == null) {
        value = raw;
        lastAt = Number.isFinite(atMs) ? atMs : null;
        fast = false;
        return value;
      }
      const rawDt =
        lastAt != null && Number.isFinite(atMs) ? (atMs - lastAt) / 1000 : 0.1;
      const dt = Number.isFinite(rawDt) && rawDt > 0 ? Math.min(rawDt, 10) : 0.1;
      if (Number.isFinite(atMs)) lastAt = atMs;

      const error = shortestHeadingDelta(value, raw);
      const magnitude = Math.abs(error);
      if (magnitude > turnEnter) fast = true;
      else if (magnitude < turnExit) fast = false;

      const tau = fast ? fastTau : slowTau;
      const alpha = 1 - Math.exp(-dt / tau);
      value += error * alpha;
      return value;
    },
    reset() {
      value = null;
      lastAt = null;
      fast = false;
    },
  };
}
