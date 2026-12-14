import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { formatDistance } from "../src/lib/units.ts";

describe("distance formatting", () => {
  it("uses meters below one kilometre", () => {
    assert.equal(formatDistance(0, "metric"), "0 m");
    assert.equal(formatDistance(850, "metric"), "850 m");
    assert.equal(formatDistance(999, "metric"), "999 m");
  });

  it("uses kilometres at one kilometre and above", () => {
    assert.equal(formatDistance(1000, "metric"), "1 km");
    assert.equal(formatDistance(1234, "metric"), "1.2 km");
    assert.equal(formatDistance(12345, "metric"), "12 km");
  });

  it("uses feet and miles for imperial units", () => {
    assert.equal(formatDistance(100, "imperial"), "328 ft");
    assert.equal(formatDistance(1000, "imperial"), "0.6 mi");
    assert.equal(formatDistance(3218.688, "imperial"), "2 mi");
  });

  it("rejects invalid values", () => {
    assert.equal(formatDistance(Number.NaN), "");
    assert.equal(formatDistance(-1), "");
  });
});
