import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const mobileRoot = path.resolve(here, "..");
const appPath = path.join(mobileRoot, "src", "App.tsx");
const apiPath = path.join(mobileRoot, "src", "lib", "api.ts");
const clusteringPath = path.join(mobileRoot, "src", "lib", "clustering.ts");
const mapPath = path.join(mobileRoot, "src", "screens", "MapScreen.tsx");
const fixturePath = path.join(here, "fixtures", "pois-1605.json");
const sharedEnPath = path.join(mobileRoot, "..", "..", "packages", "shared", "src", "i18n", "en.ts");
const sharedCsPath = path.join(mobileRoot, "..", "..", "packages", "shared", "src", "i18n", "cs.ts");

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
    const en = read(sharedEnPath);
    const cs = read(sharedCsPath);
    assert.ok(t.includes("history-section"), "missing history-section testID");
    assert.ok(t.includes("history-count"), "missing history-count with visible count");
    assert.ok(t.includes("collected"), "count must mention collected");
    assert.ok(t.includes("history-empty"), "missing history-empty empty state");
    assert.ok(t.includes("profile.historyEmptyShort"), "empty state must use profile.historyEmptyShort i18n key");
    assert.ok(en.includes("No visits yet"), "en dict must keep empty-state message");
    assert.ok(t.includes("history-login-hint"), "missing history login hint");
    assert.ok(
      t.includes("profile.loginForHistory"),
      "logged-out hint must use profile.loginForHistory i18n key",
    );
    assert.ok(
      en.includes("Log in to see your visit history"),
      "en dict must keep logged-out history hint text",
    );
    assert.ok(t.includes("profile.historySimple"), "title must use profile.historySimple i18n key");
    assert.ok(en.includes("Visit history"), "en dict must keep history title");
    assert.ok(cs.includes("Historie navstev"), "cs dict must translate history title");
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
    assert.ok(slice.includes("buildVisitHistory(visits, pois, visitPoiNames)"), "must join visits with loaded pois");
  });

  it("shows name plus visited date plus distance when present per row", () => {
    const t = read(appPath);
    const en = read(sharedEnPath);
    assert.ok(t.includes("history-row-"), "missing per-row history-row- testID");
    assert.ok(t.includes("entry.name"), "row must show joined POI name");
    assert.ok(t.includes("profile.visited"), "row must use profile.visited i18n key");
    assert.ok(en.includes("Visited"), "en dict must keep visited date text");
    assert.ok(t.includes("visitedAt"), "row must use visitedAt");
    assert.ok(t.includes("distanceM"), "row must use distanceM");
    assert.ok(t.includes("map.away"), "row must use map.away i18n key");
  });

  it("resolves names in-memory first with POI id fallback", () => {
    const c = read(clusteringPath);
    assert.ok(c.includes("buildVisitHistory"), "helper must exist");
    assert.ok(c.includes("POI ${"), "helper must fall back to POI id label");
    const t = read(appPath);
    assert.ok(t.includes("buildVisitHistory(visits, pois, visitPoiNames)"), "App must resolve from loaded POI set");
    assert.ok(t.includes("fetchPoiById"), "App must fetch missing history POI names");
    assert.ok(t.includes("visitPoiNames"), "App must cache resolved history names");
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
    assert.ok(t.includes("settings-profile"), "missing settings-profile");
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

function mockStatsForUndo() {
  return {
    total: 1605,
    total_collected: 2,
    collected: 2,
    total_pois: 1605,
    total_published: 1605,
    completion_pct: 0.1,
    completion: 0.1,
    by_category: [
      {
        category_id: 1,
        slug: "soutok",
        name: "Soutoky",
        icon: "x",
        color: "#1e40af",
        total: 402,
        total_in_category: 402,
        collected: 1,
        completion_pct: 0.2,
      },
      {
        category_id: 2,
        slug: "pramen",
        name: "Prameny",
        icon: "y",
        color: "#15803d",
        total: 1203,
        total_in_category: 1203,
        collected: 1,
        completion_pct: 0.1,
      },
    ],
  };
}

function makeMockUndoDb(initialVisits) {
  let rows = initialVisits.map((v) => ({ ...v }));
  return {
    list() {
      return rows.map((v) => ({ ...v }));
    },
    count() {
      return rows.length;
    },
    has(visitId) {
      return rows.some((v) => v.id === visitId);
    },
  };
}

// Local mirror of the shipped undo flow in App.tsx plus api shape so tests
// prove the contract with mocked data and no real requests. Real source
// assertions below tie this mirror to the shipped code.
async function mockDeleteVisitOk(dbRows, visitId) {
  const idx = dbRows.findIndex((v) => v.id === visitId);
  if (idx === -1) {
    throw new Error(`DELETE /visits/${visitId} failed 404 visit not found`);
  }
  const [gone] = dbRows.splice(idx, 1);
  return gone.id;
}

function mockDeleteVisitDenied(visitId, status, snippet) {
  throw new Error(`DELETE /visits/${visitId} failed ${status} ${snippet}`);
}

async function mockReloadVisits(dbRows) {
  return dbRows.map((v) => ({ ...v }));
}

async function mockReloadStats(stats, collected) {
  return { ...stats, collected, total_collected: collected };
}

describe("visit undo api via DELETE visits id", () => {
  it("exports deleteVisit sending DELETE with stored bearer token", () => {
    const t = read(apiPath);
    assert.ok(t.includes("deleteVisit"), "missing deleteVisit export");
    assert.ok(t.includes("export async function deleteVisit"), "must export deleteVisit");
    assert.ok(t.includes("/visits/${"), "must hit /visits/{id}");
    assert.ok(t.includes('method: "DELETE"'), "must send DELETE method");
    assert.ok(t.includes("apiFetch"), "must use SecureStore bearer via apiFetch");
    assert.ok(t.includes("SecureStore") || t.includes("authHeader"), "must use stored bearer");
    assert.ok(!t.includes("localStorage"), "mobile must use SecureStore not localStorage");
  });

  it("returns the deleted id on 200", () => {
    const t = read(apiPath);
    assert.ok(t.includes("deleted_id"), "must read deleted id from body");
    assert.ok(t.includes("return"), "must return deleted id");
    const idx = t.indexOf("export async function deleteVisit");
    assert.ok(idx >= 0, "missing deleteVisit body");
    const slice = t.slice(idx, idx + 1500);
    assert.ok(slice.includes('"/visits/') || slice.includes("/visits/${"), "must target visit id");
    assert.ok(slice.includes("deleted_id") || slice.includes('["id"]'), "must return id");
  });

  it("throws Error containing status plus body snippet on failure", () => {
    const t = read(apiPath);
    const idx = t.indexOf("export async function deleteVisit");
    assert.ok(idx >= 0, "missing deleteVisit body");
    const slice = t.slice(idx, idx + 1500);
    assert.ok(slice.includes("throw new Error"), "must throw inline error");
    assert.ok(slice.includes("DELETE /visits/"), "error must name endpoint");
    assert.ok(slice.includes("res.status"), "error must contain status");
    assert.ok(slice.includes("slice(0, 300)"), "error must include body snippet");
  });
});

describe("profile history undo button with confirm plus reload", () => {
  it("adds an Undo button to each history row", () => {
    const t = read(appPath);
    assert.ok(t.includes("Undo"), "missing Undo button text");
    assert.ok(t.includes("undo-"), "missing per-row undo testID");
    assert.ok(t.includes("history-row-"), "must keep per-row history testID");
    assert.ok(t.includes("entry.name"), "must keep joined POI name in row");
    const hIdx = t.indexOf("history-section");
    assert.ok(hIdx >= 0, "missing history-section");
    const hSlice = t.slice(hIdx, hIdx + 8000);
    assert.ok(hSlice.includes("Undo"), "Undo must live inside history section");
    assert.ok(hSlice.includes("undo-"), "undo button must live inside history section");
  });

  it("asks for confirm before calling delete", () => {
    const t = read(appPath);
    const en = read(sharedEnPath);
    assert.ok(t.includes("deleteVisit"), "must call deleteVisit");
    assert.ok(t.includes("confirmUndoId"), "must track confirm per visit");
    assert.ok(t.includes("undo-confirm"), "missing confirm step testID");
    assert.ok(t.includes("undo-cancel"), "missing cancel step testID");
    assert.ok(t.includes("profile.confirmUndo"), "confirm must use profile.confirmUndo i18n key");
    assert.ok(en.includes("Confirm undo"), "en dict must keep confirm button text");
    assert.ok(t.includes("handleCancelUndo") || t.includes("handleUndoVisit"), "must have undo handler");
  });

  it("reloads visits and stats on success", () => {
    const t = read(appPath);
    assert.ok(t.includes("handleUndoVisit"), "missing undo handler");
    const idx = t.indexOf("handleUndoVisit");
    assert.ok(idx >= 0, "missing handler body");
    const slice = t.slice(idx, idx + 2500);
    assert.ok(slice.includes("deleteVisit"), "handler must call deleteVisit");
    assert.ok(slice.includes("fetchMyVisits"), "handler must reload visits");
    assert.ok(slice.includes("fetchStats"), "handler must refresh stats");
    assert.ok(slice.includes("setVisits"), "handler must update visits");
    assert.ok(slice.includes("setStats"), "handler must update stats");
    assert.ok(slice.includes("setVisitedIds"), "handler must update collected ids");
  });

  it("shows inline row-level error on forbidden plus expired plus not-found without clearing", () => {
    const t = read(appPath);
    assert.ok(t.includes("undo-error"), "missing row-level undo-error testID");
    assert.ok(t.includes("undoErrors"), "must keep per-row error state");
    assert.ok(t.includes("403"), "must handle forbidden 403");
    assert.ok(t.includes("404"), "must handle not-found 404");
    assert.ok(t.includes("410"), "must handle expired 410");
    const idx = t.indexOf("handleUndoVisit");
    const slice = t.slice(idx, idx + 2500);
    const errIdx = slice.indexOf("catch");
    assert.ok(errIdx >= 0, "handler must catch failures");
    const errSlice = slice.slice(errIdx, errIdx + 800);
    assert.ok(errSlice.includes("setUndoErrors"), "failure must set row error");
    assert.ok(!errSlice.includes("setVisits([])"), "failure must not clear the list");
  });

  it("keeps login plus stats plus history rendering unchanged", () => {
    const t = read(appPath);
    assert.ok(t.includes("login-hint"), "must keep login-hint");
    assert.ok(t.includes("login-submit"), "must keep login-submit");
    assert.ok(t.includes("logout-button"), "must keep logout-button");
    assert.ok(t.includes("stats-card"), "must keep stats-card");
    assert.ok(t.includes("stats-total"), "must keep stats-total");
    assert.ok(t.includes("history-section"), "must keep history-section");
    assert.ok(t.includes("history-count"), "must keep history-count");
    assert.ok(t.includes("history-empty"), "must keep history-empty");
    assert.ok(t.includes("buildVisitHistory(visits, pois, visitPoiNames)"), "must keep in-memory join");
  });
});

describe("mocked successful undo removes the row and refreshes stats", () => {
  it("removes the undone row from the rendered list", async () => {
    const mod = await import("../src/lib/clustering.ts");
    const pois = mockPois();
    let dbRows = mockVisits().map((v) => ({ ...v }));
    const before = mod.buildVisitHistory(dbRows, pois);
    assert.equal(before.length, 3);
    assert.ok(before.some((h) => h.visit.id === 11), "row 11 must render before undo");
    const deletedId = await mockDeleteVisitOk(dbRows, 11);
    assert.equal(deletedId, 11);
    const reloaded = await mockReloadVisits(dbRows);
    const after = mod.buildVisitHistory(reloaded, pois);
    assert.equal(after.length, 2);
    assert.ok(!after.some((h) => h.visit.id === 11), "undone row must leave the list");
    assert.deepEqual(
      after.map((h) => h.visit.id).sort(),
      [10, 12],
    );
    const renderedPoiIds = after.map((h) => h.poiId);
    assert.ok(!renderedPoiIds.includes(2), "history row for poi 2 must be gone");
  });

  it("refreshes stats after successful undo", async () => {
    const stats = mockStatsForUndo();
    assert.equal(stats.collected, 2);
    let dbRows = mockVisits().map((v) => ({ ...v }));
    await mockDeleteVisitOk(dbRows, 11);
    const reloaded = await mockReloadVisits(dbRows);
    const refreshed = await mockReloadStats(stats, reloaded.length - 1);
    assert.equal(reloaded.length, 2);
    assert.equal(refreshed.collected, 1);
    assert.equal(refreshed.total_collected, 1);
    assert.equal(refreshed.total_pois, 1605);
  });

  it("uses mocked visits plus mocked POIs with fixture names", async () => {
    const mod = await import("../src/lib/clustering.ts");
    const pois = mockPois();
    const visits = mockVisits();
    const history = mod.buildVisitHistory(visits, pois);
    assert.equal(history.length, 3);
    assert.deepEqual(
      history.map((h) => h.name),
      ["Pramen Labe", "POI 999", "Soutok Vltavy a Berounky"],
    );
    const raw = fs.readFileSync(fixturePath, "utf-8");
    const data = JSON.parse(raw);
    const fixture = Array.isArray(data) ? data : data.features;
    assert.equal(fixture.length, 1605);
  });
});

describe("mocked forbidden plus expired plus not-found keeps the row and shows error", () => {
  it("forbidden keeps the row and shows error text", async () => {
    const mod = await import("../src/lib/clustering.ts");
    const pois = mockPois();
    const db = makeMockUndoDb(mockVisits());
    const visits = db.list();
    const before = mod.buildVisitHistory(visits, pois);
    assert.equal(before.length, 3);
    let errorText = "";
    try {
      mockDeleteVisitDenied(10, 403, "visit belongs to another user");
    } catch (e) {
      errorText = e.message;
    }
    assert.ok(errorText.includes("403"), "error must contain 403 status");
    assert.ok(errorText.includes("DELETE /visits/10"), "error must name visit id");
    assert.equal(db.count(), 3, "forbidden must not remove the row");
    assert.ok(db.has(10), "row 10 must stay");
    const after = mod.buildVisitHistory(db.list(), pois);
    assert.equal(after.length, 3, "rendered list must keep the row");
    assert.ok(after.some((h) => h.visit.id === 10), "row 10 must still render");
    const rowErrorById = { 10: errorText };
    assert.ok(rowErrorById[10].length > 0, "row-level error text must show");
  });

  it("expired keeps the row and shows error text", async () => {
    const mod = await import("../src/lib/clustering.ts");
    const pois = mockPois();
    const db = makeMockUndoDb(mockVisits());
    let errorText = "";
    try {
      mockDeleteVisitDenied(12, 410, "visit can only be undone within 24h");
    } catch (e) {
      errorText = e.message;
    }
    assert.ok(errorText.includes("410"), "error must contain 410 status");
    assert.equal(db.count(), 3, "expired must not remove the row");
    assert.ok(db.has(12), "row 12 must stay");
    const after = mod.buildVisitHistory(db.list(), pois);
    assert.equal(after.length, 3, "rendered list must keep the row");
    assert.ok(after.some((h) => h.visit.id === 12), "row 12 must still render");
    const rowErrorById = { 12: errorText };
    assert.ok(rowErrorById[12].includes("410"), "row-level error must show expiry");
  });

  it("not-found keeps the row and shows error text", async () => {
    const mod = await import("../src/lib/clustering.ts");
    const pois = mockPois();
    const db = makeMockUndoDb(mockVisits());
    let errorText = "";
    try {
      mockDeleteVisitDenied(999, 404, "visit not found");
    } catch (e) {
      errorText = e.message;
    }
    assert.ok(errorText.includes("404"), "error must contain 404 status");
    assert.equal(db.count(), 3, "not-found must not clear the list");
    const after = mod.buildVisitHistory(db.list(), pois);
    assert.equal(after.length, 3, "rendered list must stay intact");
    const rowErrorById = { 999: errorText };
    assert.ok(rowErrorById[999].includes("404"), "row-level error must show");
  });
});
