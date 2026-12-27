import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  createHeadingSmoother,
  normalizeHeading,
  shortestHeadingDelta,
} from "../src/lib/heading.ts";

describe("heading angle helpers", () => {
  it("normalizes degrees into 0-359.99", () => {
    assert.equal(normalizeHeading(0), 0);
    assert.equal(normalizeHeading(370), 10);
    assert.equal(normalizeHeading(-10), 350);
    assert.equal(normalizeHeading(-370), 350);
    assert.equal(normalizeHeading(Number.NaN), 0);
  });

  it("takes the shortest path across north", () => {
    assert.equal(shortestHeadingDelta(350, 10), 20);
    assert.equal(shortestHeadingDelta(10, 350), -20);
    assert.equal(shortestHeadingDelta(10, 10), 0);
    assert.equal(shortestHeadingDelta(0, 180), 180);
    assert.equal(shortestHeadingDelta(180, 0), -180);
  });
});

describe("heading smoother", () => {
  it("starts at the first normalized reading and unwraps across north", () => {
    const smoother = createHeadingSmoother();
    assert.equal(smoother.push(350, 0), 350);
    const next = smoother.push(10, 100);
    assert.ok(next > 350 && next < 370, `expected smooth north crossing, got ${next}`);
    const after = smoother.push(10, 200);
    assert.ok(after > next && after < 370, `expected heading to keep moving forward, got ${after}`);
  });

  it("damps a sinusoidal +-10 degree compass oscillation", () => {
    const smoother = createHeadingSmoother();
    const samples = [];
    for (let i = 0; i < 120; i += 1) {
      const raw = 100 + 10 * Math.sin((i * 2 * Math.PI) / 10);
      samples.push(smoother.push(raw, i * 100));
    }
    const settled = samples.slice(30);
    const range = Math.max(...settled) - Math.min(...settled);
    assert.ok(range < 4, `oscillation not damped enough: ${range.toFixed(2)} deg`);
  });

  it("damps random +-10 degree noise around a steady bearing", () => {
    const smoother = createHeadingSmoother();
    let seed = 42;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const samples = [];
    for (let i = 0; i < 120; i += 1) {
      samples.push(smoother.push(100 + (rand() * 20 - 10), i * 100));
    }
    const settled = samples.slice(30);
    const range = Math.max(...settled) - Math.min(...settled);
    assert.ok(range < 5, `noise not damped enough: ${range.toFixed(2)} deg`);
  });

  it("catches up quickly to a real turn", () => {
    const smoother = createHeadingSmoother();
    smoother.push(100, 0);
    let last = 100;
    for (let i = 1; i <= 10; i += 1) {
      last = smoother.push(100, i * 100);
    }
    for (let i = 11; i <= 20; i += 1) {
      last = smoother.push(190, i * 100);
    }
    assert.ok(
      Math.abs(shortestHeadingDelta(last, 190)) < 5,
      `turn response too slow: ${last}`,
    );
  });

  it("tracks a steady 30 degree per second turn without large lag", () => {
    const smoother = createHeadingSmoother();
    let output = 100;
    for (let i = 0; i <= 40; i += 1) {
      const t = i * 0.1;
      const raw = t <= 3 ? 100 + t * 30 : 190;
      output = smoother.push(raw, i * 100);
    }
    assert.ok(
      Math.abs(shortestHeadingDelta(output, 190)) < 5,
      `turn lag too large: ${output}`,
    );
  });

  it("resets and ignores invalid readings", () => {
    const smoother = createHeadingSmoother();
    assert.equal(smoother.push(40, 0), 40);
    assert.equal(smoother.push(Number.NaN, 100), 40);
    smoother.reset();
    assert.equal(smoother.push(200, 200), 200);
  });
});
