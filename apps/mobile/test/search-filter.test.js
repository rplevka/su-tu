import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const mobileRoot = path.resolve(here, "..");
const fixturePath = path.join(here, "fixtures", "pois-1605.json");
const clusteringPath = path.join(mobileRoot, "src", "lib", "clustering.ts");
const appPath = path.join(mobileRoot, "src", "App.tsx");
const mapPath = path.join(mobileRoot, "src", "screens", "MapScreen.tsx");
const sharedEnPath = path.join(mobileRoot, "..", "..", "packages", "shared", "src", "i18n", "en.ts");
const sharedCsPath = path.join(mobileRoot, "..", "..", "packages", "shared", "src", "i18n", "cs.ts");

function read(p) {
  return fs.readFileSync(p, "utf-8");
}

function loadFixture() {
  const raw = fs.readFileSync(fixturePath, "utf-8");
  const data = JSON.parse(raw);
  if (Array.isArray(data)) return data;
  if (data && Array.isArray(data.features)) return data.features;
  throw new Error("fixture must be array or FeatureCollection");
}

function haversineMeters(a, b) {
  const R = 6371000;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const s =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

describe("in-memory search plus collected filter over full dataset", () => {
  it("fixture file exists under test/fixtures", () => {
    assert.ok(fs.existsSync(fixturePath), `missing ${fixturePath}`);
  });

  it("loads 1605 POIs with no network", () => {
    const pois = loadFixture();
    assert.equal(pois.length, 1605);
    const soutok = pois.filter((p) => p.properties.category_slug === "soutok");
    const pramen = pois.filter((p) => p.properties.category_slug === "pramen");
    assert.equal(soutok.length, 402);
    assert.equal(pramen.length, 1203);
  });

  it("pure helpers exist for in-memory filtering and list ordering", async () => {
    assert.ok(fs.existsSync(clusteringPath), `missing ${clusteringPath}`);
    const mod = await import("../src/lib/clustering.ts");
    assert.equal(typeof mod.filterPoisByCategory, "function");
    assert.equal(typeof mod.filterPoisByCollected, "function");
    assert.equal(typeof mod.filterPoisBySearch, "function");
    assert.equal(typeof mod.filterPois, "function");
    assert.equal(typeof mod.sortPoisForList, "function");
    assert.equal(typeof mod.clusterPois, "function");
    assert.equal(typeof mod.nextRegionForCluster, "function");
  });

  it("mocked load yields correct All plus Collected plus Not-collected counts", async () => {
    const mod = await import("../src/lib/clustering.ts");
    const pois = loadFixture();
    const visitedIds = new Set(pois.slice(0, 100).map((p) => p.properties.id));
    assert.equal(mod.filterPoisByCollected(pois, "all", visitedIds).length, 1605);
    assert.equal(mod.filterPoisByCollected(pois, "collected", visitedIds).length, 100);
    assert.equal(mod.filterPoisByCollected(pois, "not_collected", visitedIds).length, 1505);
    assert.equal(mod.filterPois(pois, { collected: "all", visitedIds }).length, 1605);
    assert.equal(mod.filterPois(pois, { collected: "collected", visitedIds }).length, 100);
    assert.equal(
      mod.filterPois(pois, { collected: "not_collected", visitedIds }).length,
      1505,
    );
  });

  it("tolerates logged-out state by showing all when visits are missing", async () => {
    const mod = await import("../src/lib/clustering.ts");
    const pois = loadFixture();
    assert.equal(mod.filterPoisByCollected(pois, "collected", null).length, 1605);
    assert.equal(mod.filterPoisByCollected(pois, "not_collected", null).length, 1605);
    assert.equal(mod.filterPoisByCollected(pois, "collected", undefined).length, 1605);
    assert.equal(mod.filterPoisByCollected(pois, "not_collected", undefined).length, 1605);
    assert.equal(mod.filterPois(pois, { collected: "collected", visitedIds: null }).length, 1605);
    assert.equal(
      mod.filterPois(pois, { collected: "not_collected", visitedIds: null }).length,
      1605,
    );
  });

  it("yields correct name search counts case-insensitive with trim", async () => {
    const mod = await import("../src/lib/clustering.ts");
    const pois = loadFixture();
    assert.equal(mod.filterPoisBySearch(pois, "").length, 1605);
    assert.equal(mod.filterPoisBySearch(pois, "   ").length, 1605);
    assert.equal(mod.filterPoisBySearch(pois, null).length, 1605);
    assert.equal(mod.filterPoisBySearch(pois, undefined).length, 1605);
    assert.equal(mod.filterPoisBySearch(pois, "vltav").length, 31);
    assert.equal(mod.filterPoisBySearch(pois, "VLTAV").length, 31);
    assert.equal(mod.filterPoisBySearch(pois, "  vltav  ").length, 31);
    assert.equal(mod.filterPoisBySearch(pois, "labe").length, 70);
    assert.equal(mod.filterPoisBySearch(pois, "studanka").length, 600);
    assert.equal(mod.filterPoisBySearch(pois, "xyznotfound").length, 0);
  });

  it("combines category plus collected plus search in memory", async () => {
    const mod = await import("../src/lib/clustering.ts");
    const pois = loadFixture();
    const visitedIds = new Set(pois.slice(0, 100).map((p) => p.properties.id));
    const combo = (category, collected, search) =>
      mod.filterPois(pois, { category, collected, search, visitedIds }).length;
    assert.equal(combo("soutok", "all", ""), 402);
    assert.equal(combo("pramen", "all", ""), 1203);
    assert.equal(combo(null, "all", "vltav"), 31);
    assert.equal(combo("soutok", "all", "vltav"), 30);
    assert.equal(combo("pramen", "all", "vltav"), 1);
    assert.equal(combo("soutok", "collected", ""), 97);
    assert.equal(combo("pramen", "collected", ""), 3);
    assert.equal(combo("soutok", "not_collected", ""), 305);
    assert.equal(combo("pramen", "not_collected", ""), 1200);
    assert.equal(combo(null, "collected", "vltav"), 10);
    assert.equal(combo(null, "not_collected", "vltav"), 21);
    assert.equal(combo("soutok", "collected", "vltav"), 9);
    assert.equal(combo("pramen", "not_collected", "labe"), 40);
    assert.equal(combo(null, "all", "xyznotfound"), 0);
    assert.equal(combo("pramen", "all", "studanka"), 600);
    assert.equal(combo("soutok", "all", "studanka"), 0);
  });

  it("manual chain matches combined helper for every combination", async () => {
    const mod = await import("../src/lib/clustering.ts");
    const pois = loadFixture();
    const visitedIds = new Set(pois.slice(0, 100).map((p) => p.properties.id));
    const cases = [
      [null, "all", ""],
      ["soutok", "collected", "vltav"],
      ["pramen", "not_collected", "labe"],
      [null, "collected", ""],
      ["soutok", "all", "studanka"],
    ];
    for (const [category, collected, search] of cases) {
      const byCat = mod.filterPoisByCategory(pois, category);
      const byColl = mod.filterPoisByCollected(byCat, collected, visitedIds);
      const bySearch = mod.filterPoisBySearch(byColl, search);
      const combined = mod.filterPois(pois, { category, collected, search, visitedIds });
      assert.deepEqual(
        combined.map((p) => p.properties.id),
        bySearch.map((p) => p.properties.id),
      );
    }
  });
});

describe("distance-sorted list plus empty state", () => {
  it("orders nearest-first when a position exists", async () => {
    const mod = await import("../src/lib/clustering.ts");
    const pois = loadFixture();
    const position = { lat: 49.9942, lon: 14.3571 };
    const sorted = mod.sortPoisForList(pois, position);
    assert.equal(sorted.length, 1605);
    assert.equal(sorted[0].properties.id, 1);
    let prev = -1;
    for (const poi of sorted) {
      const [lon, lat] = poi.geometry.coordinates;
      const d = haversineMeters(position, { lat, lon });
      assert.ok(d >= prev - 1e-9, `not nearest-first: ${d} after ${prev}`);
      prev = d;
    }
  });

  it("keeps filtered order nearest-first for the same filtered set the map uses", async () => {
    const mod = await import("../src/lib/clustering.ts");
    const pois = loadFixture();
    const visitedIds = new Set(pois.slice(0, 100).map((p) => p.properties.id));
    const filtered = mod.filterPois(pois, {
      category: "soutok",
      collected: "not_collected",
      search: "vltav",
      visitedIds,
    });
    assert.ok(filtered.length > 0);
    const position = { lat: 49.9942, lon: 14.3571 };
    const sorted = mod.sortPoisForList(filtered, position);
    assert.equal(sorted.length, filtered.length);
    assert.deepEqual(
      new Set(sorted.map((p) => p.properties.id)),
      new Set(filtered.map((p) => p.properties.id)),
    );
    let prev = -1;
    for (const poi of sorted) {
      const [lon, lat] = poi.geometry.coordinates;
      const d = haversineMeters(position, { lat, lon });
      assert.ok(d >= prev - 1e-9);
      prev = d;
    }
  });

  it("orders by name otherwise without mutating input", async () => {
    const mod = await import("../src/lib/clustering.ts");
    const pois = loadFixture();
    const before = pois.map((p) => p.properties.id);
    const sorted = mod.sortPoisForList(pois, null);
    assert.equal(sorted.length, 1605);
    assert.deepEqual(
      pois.map((p) => p.properties.id),
      before,
    );
    for (let i = 1; i < sorted.length; i++) {
      const prevName = String(sorted[i - 1].properties.name);
      const curName = String(sorted[i].properties.name);
      const c = prevName.localeCompare(curName, "cs");
      assert.ok(c <= 0, `not by name: ${prevName} before ${curName}`);
      if (c === 0) {
        assert.ok(sorted[i - 1].properties.id < sorted[i].properties.id);
      }
    }
    const sortedUndef = mod.sortPoisForList(pois, undefined);
    assert.equal(sortedUndef.length, 1605);
    assert.equal(sortedUndef[0].properties.id, sorted[0].properties.id);
  });

  it("empty filter result stays empty through sort", async () => {
    const mod = await import("../src/lib/clustering.ts");
    const pois = loadFixture();
    const visitedIds = new Set(pois.slice(0, 100).map((p) => p.properties.id));
    const filtered = mod.filterPois(pois, {
      category: null,
      collected: "all",
      search: "xyznotfound",
      visitedIds,
    });
    assert.equal(filtered.length, 0);
    assert.equal(mod.sortPoisForList(filtered, { lat: 49.8, lon: 15.5 }).length, 0);
    assert.equal(mod.sortPoisForList(filtered, null).length, 0);
  });

  it("List tab renders same filtered set sorted with count plus empty state", () => {
    const t = read(appPath);
    const en = read(sharedEnPath);
    const cs = read(sharedCsPath);
    assert.ok(t.includes("sortedPois"), "List must render sorted filtered set");
    assert.ok(t.includes("sortPoisForList"), "List ordering must use sort helper");
    assert.ok(t.includes("filteredPois"), "must keep shared filtered state");
    assert.ok(t.includes("FlatList"), "List must use FlatList");
    assert.ok(t.includes("data={sortedPois}"), "FlatList must render sorted set");
    assert.ok(t.includes("pois={filteredPois}"), "Map must render same filtered set");
    assert.ok(t.includes("list-count"), "missing list-count with visible count");
    assert.ok(t.includes("map.places"), "count must use map.places i18n key");
    assert.ok(en.includes("places"), "en dict must keep places count text");
    assert.ok(t.includes("list-empty"), "missing list-empty empty state");
    assert.ok(t.includes("map.listEmpty"), "empty state must use map.listEmpty i18n key");
    assert.ok(en.includes("No places match"), "en dict must keep empty-state message");
    assert.ok(cs.includes("Filtrum"), "cs dict must translate empty-state message");
    assert.ok(t.includes("haversineMeters"), "distance must reuse shared haversine");
  });
});

describe("search plus collected UI stays in memory with no extra request", () => {
  it("has search field plus All versus Collected versus Not-collected selector", () => {
    const t = read(appPath);
    const en = read(sharedEnPath);
    const cs = read(sharedCsPath);
    assert.ok(t.includes("search-input"), "missing search-input testID");
    assert.ok(t.includes("filter-search"), "missing filter-search label");
    assert.ok(t.includes("TextInput"), "search must be a TextInput");
    assert.ok(t.includes("filter.searchPlaceholder"), "search must use filter.searchPlaceholder i18n key");
    assert.ok(en.includes("Search name"), "en dict must keep search placeholder");
    assert.ok(t.includes("filter-all"), "missing filter-all selector");
    assert.ok(t.includes("filter-collected"), "missing filter-collected selector");
    assert.ok(t.includes("filter-not-collected"), "missing filter-not-collected selector");
    assert.ok(t.includes("filter.collected"), "must use filter.collected i18n key");
    assert.ok(t.includes("filter.notCollected"), "must use filter.notCollected i18n key");
    assert.ok(en.includes("Not collected"), "en dict must keep Not collected label");
    assert.ok(cs.includes("Nesebrane"), "cs dict must translate Not collected label");
    assert.ok(t.includes("filter-count"), "missing visible count");
    assert.ok(t.includes("filter-sheet"), "missing filter sheet");
    assert.ok(t.includes("settings-sheet"), "missing settings sheet");
    assert.ok(t.includes("open-filters"), "missing filter button");
    assert.ok(t.includes("open-settings"), "missing settings button");
    assert.ok(t.includes("FunnelIcon"), "missing funnel icon");
    assert.ok(t.includes("GearIcon"), "missing gear icon");
    assert.ok(t.includes("lang-toggle"), "missing CS/EN language toggle");
  });

  it("combines search plus collected plus category in memory", () => {
    const t = read(appPath);
    const en = read(sharedEnPath);
    assert.ok(t.includes("filterPoisByCategory"), "must combine category chips");
    assert.ok(t.includes("filterPoisByCollected"), "must combine collected selector");
    assert.ok(t.includes("filterPoisBySearch"), "must combine name search");
    assert.ok(t.includes("collectedFilter"), "missing collected filter state");
    assert.ok(t.includes("visitsUnauthorized"), "must tolerate logged-out visits");
    assert.ok(t.includes("filter.loginHint"), "logged-out hint must use filter.loginHint i18n key");
    assert.ok(en.includes("currently showing all"), "en dict must keep logged-out fallback hint");
  });

  it("typing never triggers a paged load", () => {
    const t = read(appPath);
    assert.ok(t.includes("fetchAllPois"), "must keep paged load");
    assert.ok(t.includes("isDetailedViewport"), "must keep viewport lazy load");
    assert.ok(t.includes("maxPages"), "must cap wide viewport paging");
    assert.ok(t.includes("no extra network request per keystroke"), "must document in-memory typing");
    assert.ok(t.includes("handleSearchChange"), "missing search change handler");
    assert.ok(t.includes("handleCollectedFilterChange"), "missing collected change handler");
    const loadIdx = t.indexOf("}, [bbox, activeCategory]);");
    assert.ok(loadIdx >= 0, "paged load must depend only on bbox plus category");
  });

  it("keeps Map plus List plus Profile tabs working", () => {
    const t = read(appPath);
    assert.ok(t.includes("tab-map"), "missing tab-map");
    assert.ok(t.includes("tab-list"), "missing tab-list");
    assert.ok(t.includes("settings-profile"), "missing settings-profile");
    assert.ok(t.includes("profile-screen"), "missing profile-screen");
    assert.ok(t.includes("stats-card"), "missing stats-card");
    assert.ok(t.includes("login-hint"), "missing login-hint");
  });

  it("clustering plus detail plus locate-me still covered", () => {
    const m = read(mapPath);
    assert.ok(m.includes("cluster"), "MapScreen must render clusters");
    assert.ok(m.includes("onSelect"), "MapScreen must keep POI tap opening detail via onSelect");
    assert.ok(m.includes("poi-detail"), "MapScreen must keep poi-detail card");
    assert.ok(m.includes("animateToRegion"), "cluster tap must animate map to zoom in");
    assert.ok(m.includes("locate-button"), "missing locate-button testID");
    assert.ok(m.includes("onLocate"), "missing onLocate wiring");
    assert.ok(m.includes("leafletUpdateScript"), "must send user location dot to map");
    assert.ok(m.includes("accuracy"), "must keep user location accuracy");
    assert.ok(m.includes("watchHeadingAsync"), "must watch compass heading");
    assert.ok(m.includes("leafletUserScript"), "must update the user heading marker");
    assert.ok(m.includes("centerOnFix"), "locate must center when the fix arrives");
    assert.ok(m.includes("locateGlyph"), "locate must use a map crosshair icon");
    assert.ok(
      m.includes("centerOnFix.current = false"),
      "locate must center on the last known fix immediately",
    );
    assert.ok(m.includes("closeDetail"), "POI sheet must animate closed");
    assert.ok(m.includes("translateY"), "POI sheet must slide from the bottom");
    assert.ok(m.includes("detail.errorTooFar"), "collect errors must be localized");
    assert.ok(m.includes("visitedIds"), "MapScreen must keep visitedIds set");
    assert.ok(m.includes("opacity"), "MapScreen must keep collected dimming via opacity");
  });

  it("uses mock data with no network calls in tests", () => {
    const self = read(path.join(here, "search-filter.test.js"));
    const fetchCall = "fet" + "ch(";
    const httpPlain = "ht" + "tp://";
    const httpSecure = "ht" + "tps://";
    assert.ok(!self.includes(fetchCall), "search filter test must not use network");
    assert.ok(!self.includes(httpPlain), "search filter test must not use http");
    assert.ok(!self.includes(httpSecure), "search filter test must not use https");
    assert.ok(self.includes("fixtures/pois-1605"), "must load checked-in fixture");
  });
});
