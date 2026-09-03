import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const mobileRoot = path.resolve(here, "..");
const appPath = path.join(mobileRoot, "src", "App.tsx");
const clusteringPath = path.join(mobileRoot, "src", "lib", "clustering.ts");
const mapPath = path.join(mobileRoot, "src", "screens", "MapScreen.tsx");
const fixturePath = path.join(here, "fixtures", "pois-1605.json");

function read(p) {
  return fs.readFileSync(p, "utf-8");
}

function mockPois() {
  return [
    {
      type: "Feature",
      geometry: { type: "Point", coordinates: [14.3571, 49.9942] },
      properties: { id: 1, name: "Soutok Vltavy a Berounky", category_slug: "soutok" },
    },
    {
      type: "Feature",
      geometry: { type: "Point", coordinates: [15.5381, 50.7743] },
      properties: { id: 2, name: "Pramen Labe", category_slug: "pramen" },
    },
    {
      type: "Feature",
      geometry: { type: "Point", coordinates: [13.5613, 48.9746] },
      properties: { id: 3, name: "Pramen Vltavy", category_slug: "pramen" },
    },
  ];
}

function mockVisits() {
  return [
    { id: 10, poi_id: 1, visited_at: "2024-01-10T10:00:00.000Z", distance_m: 12.3 },
    { id: 11, poi_id: 2, visited_at: "2024-06-05T12:00:00.000Z", distance_m: null },
    { id: 12, poi_id: 999, visited_at: "2024-03-20T08:00:00.000Z", distance_m: 45.6 },
  ];
}

function loadFixture() {
  const raw = fs.readFileSync(fixturePath, "utf-8");
  const data = JSON.parse(raw);
  if (Array.isArray(data)) return data;
  if (data && Array.isArray(data.features)) return data.features;
  throw new Error("fixture must be array or FeatureCollection");
}

describe("visit history join from mocked visits plus mocked POIs", () => {
  it("helper exists as pure in-memory join", async () => {
    assert.ok(fs.existsSync(clusteringPath), `missing ${clusteringPath}`);
    const mod = await import("../src/lib/clustering.ts");
    assert.equal(typeof mod.buildVisitHistory, "function");
  });

  it("mocked visits joined with mocked POIs yield correct order plus names plus counts", async () => {
    const mod = await import("../src/lib/clustering.ts");
    const pois = mockPois();
    const visits = mockVisits();
    const history = mod.buildVisitHistory(visits, pois);
    assert.equal(history.length, 3);
    assert.deepEqual(
      history.map((h) => h.visit.id),
      [11, 12, 10],
    );
    assert.deepEqual(
      history.map((h) => h.name),
      ["Pramen Labe", "POI 999", "Soutok Vltavy a Berounky"],
    );
    assert.deepEqual(
      history.map((h) => h.poiId),
      [2, 999, 1],
    );
    assert.equal(history[0].visitedAt, "2024-06-05T12:00:00.000Z");
    assert.equal(history[1].visitedAt, "2024-03-20T08:00:00.000Z");
    assert.equal(history[2].visitedAt, "2024-01-10T10:00:00.000Z");
  });

  it("shows distance when present and null otherwise", async () => {
    const mod = await import("../src/lib/clustering.ts");
    const history = mod.buildVisitHistory(mockVisits(), mockPois());
    const byId = new Map(history.map((h) => [h.visit.id, h]));
    assert.equal(byId.get(10).distanceM, 12.3);
    assert.equal(byId.get(11).distanceM, null);
    assert.equal(byId.get(12).distanceM, 45.6);
  });

  it("falls back to POI id label when POI is not loaded", async () => {
    const mod = await import("../src/lib/clustering.ts");
    const pois = mockPois().slice(0, 1);
    const visits = [{ id: 20, poi_id: 777, visited_at: "2024-05-01T00:00:00.000Z" }];
    const history = mod.buildVisitHistory(visits, pois);
    assert.equal(history.length, 1);
    assert.equal(history[0].name, "POI 777");
    assert.ok(history[0].name.includes("777"), "fallback must contain poi id");
  });

  it("orders missing dates last without mutating inputs", async () => {
    const mod = await import("../src/lib/clustering.ts");
    const pois = mockPois();
    const visits = [
      { id: 30, poi_id: 1 },
      { id: 31, poi_id: 2, visited_at: "2024-04-01T00:00:00.000Z" },
      { id: 32, poi_id: 3, visited_at: null },
    ];
    const beforeVisits = JSON.stringify(visits);
    const beforePois = JSON.stringify(pois);
    const history = mod.buildVisitHistory(visits, pois);
    assert.equal(history.length, 3);
    assert.equal(history[0].visit.id, 31);
    assert.deepEqual(
      history.slice(1).map((h) => h.visit.id).sort(),
      [30, 32],
    );
    assert.equal(JSON.stringify(visits), beforeVisits);
    assert.equal(JSON.stringify(pois), beforePois);
  });

  it("empty visits stay empty", async () => {
    const mod = await import("../src/lib/clustering.ts");
    assert.deepEqual(mod.buildVisitHistory([], mockPois()), []);
    assert.deepEqual(mod.buildVisitHistory(null, mockPois()), []);
    assert.deepEqual(mod.buildVisitHistory(undefined, mockPois()), []);
  });

  it("fixture join resolves real names with correct counts", async () => {
    const mod = await import("../src/lib/clustering.ts");
    const pois = loadFixture();
    assert.equal(pois.length, 1605);
    const first = pois[0];
    const second = pois[1];
    const visits = [
      { id: 100, poi_id: first.properties.id, visited_at: "2024-02-01T00:00:00.000Z", distance_m: 8 },
      { id: 101, poi_id: second.properties.id, visited_at: "2024-07-01T00:00:00.000Z", distance_m: null },
    ];
    const history = mod.buildVisitHistory(visits, pois);
    assert.equal(history.length, 2);
    assert.equal(history[0].visit.id, 101);
    assert.equal(history[0].name, String(second.properties.name));
    assert.equal(history[1].visit.id, 100);
    assert.equal(history[1].name, String(first.properties.name));
  });
});

describe("profile history section below stats card", () => {
  it("has history section with visible count plus empty state plus login hint", () => {
    const t = read(appPath);
    assert.ok(t.includes("history-section"), "missing history-section testID");
    assert.ok(t.includes("history-count"), "missing history-count with visible count");
    assert.ok(t.includes("collected"), "count must mention collected");
    assert.ok(t.includes("history-empty"), "missing history-empty empty state");
    assert.ok(t.includes("No visits yet"), "missing empty-state message");
    assert.ok(t.includes("history-login-hint"), "missing history login hint");
    assert.ok(
      t.includes("Log in to see your visit history"),
      "missing logged-out history hint text",
    );
    assert.ok(t.includes("Visit history"), "missing history title");
  });

  it("history section sits below the stats card", () => {
    const t = read(appPath);
    const statsIdx = t.indexOf("stats-card");
    const historyIdx = t.indexOf("history-section");
    assert.ok(statsIdx >= 0, "missing stats-card");
    assert.ok(historyIdx >= 0, "missing history-section");
    assert.ok(historyIdx > statsIdx, "history-section must be below stats-card");
    const profileIdx = t.indexOf("profile-screen");
    assert.ok(profileIdx >= 0, "missing profile-screen");
    assert.ok(historyIdx > profileIdx, "history must live inside profile-screen");
  });

  it("joins already fetched visits with already loaded POIs with no extra request", () => {
    const t = read(appPath);
    assert.ok(t.includes("buildVisitHistory"), "must join via buildVisitHistory");
    assert.ok(t.includes("visitHistory"), "missing visitHistory memo");
    assert.ok(
      t.includes("no extra network request to render history"),
      "must document in-memory history",
    );
    assert.ok(t.includes("newest-first"), "must document newest-first ordering");
    assert.ok(t.includes("setVisits"), "must keep visits from already fetched data");
    assert.ok(t.includes("fetchMyVisits"), "must reuse already fetched visits");
    const idx = t.indexOf("visitHistory");
    const slice = t.slice(idx, idx + 900);
    const fetchCall = "fet" + "ch(";
    assert.ok(!slice.includes(fetchCall), "history memo must not trigger a request");
    assert.ok(slice.includes("buildVisitHistory(visits, pois)"), "must join visits with loaded pois");
  });

  it("shows name plus visited date plus distance when present per row", () => {
    const t = read(appPath);
    assert.ok(t.includes("history-row-"), "missing per-row history-row- testID");
    assert.ok(t.includes("entry.name"), "row must show joined POI name");
    assert.ok(t.includes("Visited"), "row must show visited date");
    assert.ok(t.includes("visitedAt"), "row must use visitedAt");
    assert.ok(t.includes("distanceM"), "row must use distanceM");
    assert.ok(t.includes("m away"), "row must show distance when present");
  });

  it("resolves names in-memory first with POI id fallback", () => {
    const c = read(clusteringPath);
    assert.ok(c.includes("buildVisitHistory"), "helper must exist");
    assert.ok(c.includes("POI ${"), "helper must fall back to POI id label");
    const t = read(appPath);
    assert.ok(t.includes("buildVisitHistory(visits, pois)"), "App must resolve from loaded POI set");
  });

  it("tolerates logged-out state via visitsUnauthorized", () => {
    const t = read(appPath);
    assert.ok(t.includes("visitsUnauthorized"), "history must gate on visitsUnauthorized");
    const hIdx = t.indexOf("history-section");
    const hSlice = t.slice(hIdx, hIdx + 2000);
    assert.ok(hSlice.includes("visitsUnauthorized"), "history section must check logged-out state");
    assert.ok(hSlice.includes("history-login-hint"), "logged-out must show history hint");
  });
});

describe("stats plus login plus map plus list still work", () => {
  it("keeps stats card with total plus completion plus per-category", () => {
    const t = read(appPath);
    assert.ok(t.includes("stats-card"), "missing stats-card");
    assert.ok(t.includes("stats-total"), "missing stats-total");
    assert.ok(t.includes("stats-completion"), "missing stats-completion");
    assert.ok(t.includes("by_category"), "missing per-category breakdown");
    assert.ok(t.includes("stat-"), "missing per-category stat- testID");
    assert.ok(t.includes("stats-local"), "missing local stats-local line");
    assert.ok(t.includes("fetchStats"), "must keep live stats load");
  });

  it("keeps login form plus logout", () => {
    const t = read(appPath);
    assert.ok(t.includes("login-hint"), "missing login-hint");
    assert.ok(t.includes("login-email"), "missing login-email");
    assert.ok(t.includes("login-password"), "missing login-password");
    assert.ok(t.includes("login-submit"), "missing login-submit");
    assert.ok(t.includes("logout-button"), "missing logout-button");
  });

  it("keeps Map plus List tabs with search plus collected plus distance sort", () => {
    const t = read(appPath);
    assert.ok(t.includes("tab-map"), "missing tab-map");
    assert.ok(t.includes("tab-list"), "missing tab-list");
    assert.ok(t.includes("tab-profile"), "missing tab-profile");
    assert.ok(t.includes("search-input"), "missing search-input");
    assert.ok(t.includes("filter-collected"), "missing collected selector");
    assert.ok(t.includes("filterPoisBySearch"), "must keep search filter");
    assert.ok(t.includes("filterPoisByCollected"), "must keep collected filter");
    assert.ok(t.includes("sortPoisForList"), "must keep distance-sorted list");
    assert.ok(t.includes("FlatList"), "List must keep FlatList");
    assert.ok(t.includes("data={sortedPois}"), "List must render sorted set");
    assert.ok(t.includes("pois={filteredPois}"), "Map must render filtered set");
    const m = read(mapPath);
    assert.ok(m.includes("poi-detail"), "Map must keep detail");
    assert.ok(m.includes("cluster"), "Map must keep clusters");
  });

  it("uses mock data with no network calls in tests", () => {
    const self = read(path.join(here, "visit-history.test.js"));
    const fetchCall = "fet" + "ch(";
    const httpPlain = "ht" + "tp://";
    const httpSecure = "ht" + "tps://";
    assert.ok(!self.includes(fetchCall), "history test must not use network");
    assert.ok(!self.includes(httpPlain), "history test must not use http");
    assert.ok(!self.includes(httpSecure), "history test must not use https");
    assert.ok(
      self.includes("mockPois") && self.includes("mockVisits"),
      "must use mocked visits plus mocked POIs",
    );
    assert.ok(self.includes("fixtures/pois-1605"), "must also join checked-in fixture");
  });
});
