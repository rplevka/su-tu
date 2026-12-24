import { describe, expect, it } from "vitest";
import { achievementCompletionRatio, sortAchievementsByCompletion } from "./achievements";

describe("achievement completion sorting", () => {
  it("sorts by completion ratio descending", () => {
    const items = [
      { key: "zero", value: 0, target: 10, earned: false, earned_pct: 0 },
      { key: "half", value: 5, target: 10, earned: false, earned_pct: 10 },
      { key: "done", value: 39, target: 39, earned: true, earned_pct: 2 },
      { key: "quarter", value: 1, target: 4, earned: false, earned_pct: 5 },
    ];
    const sorted = sortAchievementsByCompletion(items, (item) => ({
      value: item.value,
      target: item.target,
    }));
    expect(sorted.map((item) => item.key)).toEqual(["done", "half", "quarter", "zero"]);
  });

  it("breaks equal completion by earned, then earner percentage", () => {
    const sorted = sortAchievementsByCompletion(
      [
        { key: "low-pct", value: 1, target: 2, earned: false, earned_pct: 1 },
        { key: "high-pct", value: 2, target: 4, earned: false, earned_pct: 9 },
        { key: "earned", value: 5, target: 5, earned: true, earned_pct: 0 },
      ],
      (item) => ({ value: item.value, target: item.target }),
    );
    expect(sorted.map((item) => item.key)).toEqual(["earned", "high-pct", "low-pct"]);
  });

  it("handles zero and invalid targets", () => {
    expect(achievementCompletionRatio(3, 0)).toBe(0);
    expect(achievementCompletionRatio(3, Number.NaN)).toBe(0);
    expect(achievementCompletionRatio(2, 4)).toBe(0.5);
  });
});
