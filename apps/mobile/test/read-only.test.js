import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const apiPath = path.join(root, "src", "lib", "api.ts");
const mapPath = path.join(root, "src", "screens", "MapScreen.tsx");
const locPath = path.join(root, "src", "hooks", "useLocation.ts");
const appPath = path.join(root, "src", "App.tsx");

function read(p) {
  return fs.readFileSync(p, "utf-8");
}

describe("mobile read-only parity files exist", () => {
  it("all required files exist", () => {
    for (const p of [apiPath, mapPath, locPath, appPath]) {
      assert.ok(fs.existsSync(p), `missing ${p}`);
    }
  });

  it("added lines contain no em dash", () => {
    for (const p of [apiPath, mapPath, locPath, appPath]) {
      const text = read(p);
      assert.ok(!text.includes("\u2014"), `${p} contains em dash`);
    }
    const testSelf = read(path.join(here, "read-only.test.js"));
    assert.ok(!testSelf.includes("\u2014"), "test contains em dash");
  });
});

describe("api.ts read paths only", () => {
  it("exports fetchPois, fetchCategories, fetchMyVisits", () => {
    const t = read(apiPath);
    assert.ok(t.includes("fetchPois"), "missing fetchPois");
    assert.ok(t.includes("fetchCategories"), "missing fetchCategories");
    assert.ok(t.includes("fetchMyVisits"), "missing fetchMyVisits");
  });

  it("uses SecureStore bearer and /api/v1", () => {
    const t = read(apiPath);
    assert.ok(t.includes("expo-secure-store"), "missing SecureStore import");
    assert.ok(t.includes("getItemAsync"), "missing getItemAsync");
    assert.ok(t.includes("access_token"), "missing access_token key");
    assert.ok(t.includes("Bearer"), "missing Bearer header");
    assert.ok(t.includes("/api/v1") || t.includes("api/v1"), "missing /api/v1 base");
  });

  it("has no write paths and no localStorage", () => {
    const t = read(apiPath);
    assert.ok(!t.includes("postVisit"), "api.ts must not contain postVisit");
    assert.ok(!t.includes("POST /visits"), "api.ts must not POST visits");
    assert.ok(!t.includes("localStorage"), "mobile must use SecureStore, not localStorage");
  });

  it("typed GeoJSON and bbox guard", () => {
    const t = read(apiPath);
    assert.ok(t.includes("PoiFeature"), "missing typed GeoJSON");
    assert.ok(t.includes("FeatureCollection"), "missing FeatureCollection");
    assert.ok(t.includes("isBboxUsable"), "missing isBboxUsable");
  });
});

describe("useLocation hook", () => {
  it("uses foreground permission with rationale and accuracy", () => {
    const t = read(locPath);
    assert.ok(
      t.includes("requestForegroundPermissionsAsync"),
      "missing foreground permission request",
    );
    assert.ok(t.includes("accuracy"), "missing accuracy exposure");
    assert.ok(t.includes("locate"), "missing locate function");
    assert.ok(t.includes("clear"), "missing clear function");
  });

  it("exposes position with lat lon accuracy timestamp", () => {
    const t = read(locPath);
    assert.ok(t.includes("lat"), "missing lat");
    assert.ok(t.includes("lon"), "missing lon");
    assert.ok(t.includes("timestamp"), "missing timestamp");
  });
});

describe("MapScreen", () => {
  it("uses react-native-maps with plain markers", () => {
    const t = read(mapPath);
    assert.ok(t.includes("react-native-maps"), "missing react-native-maps");
    assert.ok(t.includes("MapView"), "missing MapView");
    assert.ok(t.includes("Marker"), "missing Marker");
    assert.ok(t.includes("bboxFromRegion"), "missing bboxFromRegion");
    assert.ok(t.includes("onRegionChange"), "missing region to bbox wiring");
  });

  it("has category filter chips and collected dimming", () => {
    const t = read(mapPath);
    assert.ok(t.includes("activeCategory") || t.includes("category"), "missing category filter");
    assert.ok(t.includes("visitedIds"), "missing visitedIds set");
    assert.ok(t.includes("opacity"), "missing collected dimming via opacity");
  });

  it("detail shows name distance collected coords without Collect button", () => {
    const t = read(mapPath);
    assert.ok(t.includes("distance") || t.includes("away"), "missing distance display");
    assert.ok(t.includes("collected"), "missing collected state");
    assert.ok(t.includes("toFixed(5)"), "missing coords display");
    assert.ok(!t.includes("postVisit"), "MapScreen must not post visits");
    assert.ok(!t.includes("Log visit"), "MapScreen must not have Collect button yet");
  });

  it("reuses shared tokens and haversine, no duplicate geo math", () => {
    const t = read(mapPath);
    assert.ok(t.includes("@su-tu/shared"), "missing shared import");
    assert.ok(t.includes("haversineMeters"), "missing haversine import");
    assert.ok(t.includes("categoryTokens"), "missing tokens import");
    assert.ok(!t.includes("6371000"), "must not duplicate haversine math");
  });
});

describe("App tabs scaffold", () => {
  it("has Map List Profile bottom tabs with Map primary", () => {
    const t = read(appPath);
    assert.ok(t.includes("Map"), "missing Map tab");
    assert.ok(t.includes("List"), "missing List tab");
    assert.ok(t.includes("Profile"), "missing Profile tab");
    assert.ok(t.includes("tab-map"), "missing tab-map testID");
    assert.ok(t.includes("tab-list"), "missing tab-list testID");
    assert.ok(t.includes("tab-profile"), "missing tab-profile testID");
  });

  it("List shows same filtered POIs", () => {
    const t = read(appPath);
    assert.ok(t.includes("FlatList") || t.includes("filteredPois"), "missing filtered list");
    assert.ok(t.includes("filteredPois"), "missing shared filtered state");
  });

  it("Profile shows login hint plus stats placeholder", () => {
    const t = read(appPath);
    assert.ok(t.toLowerCase().includes("log in"), "missing login hint");
    assert.ok(t.includes("stats-placeholder") || t.includes("Stats"), "missing stats placeholder");
  });

  it("no Collect button and no duplicate geo math", () => {
    const t = read(appPath);
    assert.ok(!t.includes("postVisit"), "App must not post visits yet");
    assert.ok(!t.includes("Log visit"), "App must not have Collect button yet");
    assert.ok(!t.includes("6371000"), "must reuse shared haversine");
    assert.ok(t.includes("haversineMeters"), "List distance must use shared haversine");
  });
});

describe("bbox helpers follow 13.3", () => {
  function bboxFromRegion(region) {
    const minLat = region.latitude - region.latitudeDelta / 2;
    const maxLat = region.latitude + region.latitudeDelta / 2;
    const minLon = region.longitude - region.longitudeDelta / 2;
    const maxLon = region.longitude + region.longitudeDelta / 2;
    const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
    return [
      clamp(minLon, -180, 180).toFixed(5),
      clamp(minLat, -90, 90).toFixed(5),
      clamp(maxLon, -180, 180).toFixed(5),
      clamp(maxLat, -90, 90).toFixed(5),
    ].join(",");
  }

  function isBboxUsable(bbox) {
    if (!bbox) return false;
    const parts = bbox.split(",").map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return false;
    const [minLon, minLat, maxLon, maxLat] = parts;
    if (minLon >= maxLon || minLat >= maxLat) return false;
    if (minLon < -180 || maxLon > 180 || minLat < -90 || maxLat > 90) return false;
    if (maxLon - minLon > 2 || maxLat - minLat > 2) return false;
    return true;
  }

  it("formats CZ region to bbox string", () => {
    const bbox = bboxFromRegion({ latitude: 49.8, longitude: 15.5, latitudeDelta: 1, longitudeDelta: 1 });
    assert.equal(bbox, "15.00000,49.30000,16.00000,50.30000");
    assert.ok(isBboxUsable(bbox));
  });

  it("rejects bbox larger than 2deg", () => {
    assert.equal(isBboxUsable("12.00000,48.50000,19.00000,51.10000"), false);
    assert.equal(isBboxUsable("15.00000,49.30000,16.00000,50.30000"), true);
  });
});
