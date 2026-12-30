import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  bearingDegrees,
  buildAppleMapsNavigationUrl,
  buildGeoNavigationUrl,
  buildMapyNavigationUrl,
  directionArrow,
  navigationNotificationText,
  navigationStatus,
  normalizeBearing,
} from "../src/lib/navigation.ts";

describe("navigation bearing helpers", () => {
  it("normalizes bearings into 0-359.99", () => {
    assert.equal(normalizeBearing(-10), 350);
    assert.equal(normalizeBearing(370), 10);
    assert.equal(normalizeBearing(Number.NaN), 0);
  });

  it("computes cardinal initial bearings", () => {
    const origin = { lat: 50, lon: 14 };
    assert.ok(Math.abs(bearingDegrees(origin, { lat: 51, lon: 14 })) < 0.01);
    assert.ok(
      Math.abs(bearingDegrees(origin, { lat: 50, lon: 15 }) - 90) < 0.5,
    );
    assert.ok(
      Math.abs(bearingDegrees(origin, { lat: 49, lon: 14 }) - 180) < 0.01,
    );
    assert.ok(
      Math.abs(bearingDegrees(origin, { lat: 50, lon: 13 }) - 270) < 0.5,
    );
  });

  it("maps bearings to eight direction arrows", () => {
    assert.equal(directionArrow(0), "↑");
    assert.equal(directionArrow(45), "↗");
    assert.equal(directionArrow(90), "→");
    assert.equal(directionArrow(135), "↘");
    assert.equal(directionArrow(180), "↓");
    assert.equal(directionArrow(225), "↙");
    assert.equal(directionArrow(270), "←");
    assert.equal(directionArrow(315), "↖");
    assert.equal(directionArrow(359), "↑");
  });

  it("computes line-of-sight distance and heading-relative direction", () => {
    const status = navigationStatus(
      { lat: 50, lon: 14 },
      { lat: 50.001, lon: 14 },
      10,
    );
    assert.ok(status.distanceM > 100 && status.distanceM < 115);
    assert.ok(status.bearingDeg < 0.1);
    assert.ok(Math.abs(status.relativeDeg - 350) < 0.5);
    assert.equal(status.arrow, "↑");

    const facingAway = navigationStatus(
      { lat: 50, lon: 14 },
      { lat: 50.001, lon: 14 },
      180,
    );
    assert.ok(Math.abs(facingAway.relativeDeg - 180) < 0.5);
    assert.equal(facingAway.arrow, "↓");
  });
});

describe("external navigation links", () => {
  it("builds a geo URI with encoded label", () => {
    assert.equal(
      buildGeoNavigationUrl(50.1234567, 14.9876543),
      "geo:50.123457,14.987654?q=50.123457,14.987654",
    );
    assert.equal(
      buildGeoNavigationUrl(50.1234567, 14.9876543, "Soutok (Labe)"),
      "geo:50.123457,14.987654?q=50.123457,14.987654(Soutok%20%28Labe%29)",
    );
  });

  it("builds an Apple Maps destination URL for iOS", () => {
    assert.equal(
      buildAppleMapsNavigationUrl(50.1234567, 14.9876543),
      "https://maps.apple.com/?daddr=50.123457,14.987654",
    );
    assert.equal(
      buildAppleMapsNavigationUrl(50.1234567, 14.9876543, "Soutok (Labe)"),
      "https://maps.apple.com/?daddr=50.123457,14.987654&q=Soutok%20(Labe)",
    );
  });

  it("builds the mapy.cz fallback URL", () => {
    const url = buildMapyNavigationUrl(50.1234567, 14.9876543, "Soutok Labe");
    assert.ok(url.startsWith("https://mapy.cz/turisticka?ds=1"));
    assert.ok(url.includes("x=14.9876543"));
    assert.ok(url.includes("y=50.1234567"));
    assert.ok(url.includes("q=Soutok%20Labe"));
  });
});

describe("navigation notification text", () => {
  const labels = {
    locating: "Locating...",
    azimuth: (deg) => `Azimuth ${deg} deg`,
  };

  it("shows the target and locating state before a fix", () => {
    assert.deepEqual(
      navigationNotificationText("Soutok", null, "metric", labels),
      { title: "Soutok", body: "Locating..." },
    );
  });

  it("shows arrow, distance and bearing while navigating", () => {
    const status = navigationStatus(
      { lat: 50, lon: 14 },
      { lat: 50.012, lon: 14 },
    );
    const metric = navigationNotificationText("Soutok", status, "metric", labels);
    assert.equal(metric.title, "↑ 1.3 km - Soutok");
    assert.equal(metric.body, "Azimuth 0 deg");
    const imperial = navigationNotificationText("Soutok", status, "imperial", labels);
    assert.equal(imperial.title, "↑ 0.8 mi - Soutok");
  });

  it("updates arrow and azimuth relative to phone heading while rotated", () => {
    const facingEast = navigationStatus(
      { lat: 50, lon: 14 },
      { lat: 50.012, lon: 14 },
      90,
    );
    const text = navigationNotificationText("Soutok", facingEast, "metric", labels);
    assert.equal(text.title, "← 1.3 km - Soutok");
    assert.equal(text.body, "Azimuth 270 deg");
  });
});
