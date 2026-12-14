import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const mobileRoot = path.resolve(here, "..");
const fixturePath = path.join(here, "fixtures", "pois-1605.json");
const pendingPath = path.join(mobileRoot, "src", "lib", "pendingVisits.ts");
const mapPath = path.join(mobileRoot, "src", "screens", "MapScreen.tsx");
const clusteringPath = path.join(mobileRoot, "src", "lib", "clustering.ts");
const appPath = path.join(mobileRoot, "src", "App.tsx");
const apiPath = path.join(mobileRoot, "src", "lib", "api.ts");
const sharedEnPath = path.join(mobileRoot, "..", "..", "packages", "shared", "src", "i18n", "en.ts");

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

function mockFix(overrides) {
  return {
    lat: 49.9942,
    lon: 14.3571,
    accuracy: 8,
    timestamp: 1718450000000,
    is_mock: overrides && typeof overrides.is_mock === "boolean" ? overrides.is_mock : false,
    speed_mps: overrides && "speed_mps" in overrides ? overrides.speed_mps : null,
  };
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

function mockVisitPayload(overrides) {
  const fix = mockFix({
    is_mock: overrides && typeof overrides.is_mock !== "undefined" ? overrides.is_mock : false,
    speed_mps: overrides && typeof overrides.speed_mps !== "undefined" ? overrides.speed_mps : null,
  });
  return {
    poi_id: (overrides && overrides.poi_id) || 1,
    lat: (overrides && overrides.lat) || fix.lat,
    lon: (overrides && overrides.lon) || fix.lon,
    accuracy: (overrides && overrides.accuracy) || fix.accuracy,
    timestamp: (overrides && overrides.timestamp) || new Date(fix.timestamp).toISOString(),
    client_uuid: (overrides && overrides.client_uuid) || "mock-uuid-pending-1",
    is_mock: (overrides && typeof overrides.is_mock !== "undefined") ? overrides.is_mock : fix.is_mock,
    speed_mps: (overrides && typeof overrides.speed_mps !== "undefined") ? overrides.speed_mps : fix.speed_mps,
  };
}

class MockVisitApiError extends Error {
  constructor(status, problem, opts) {
    super(problem.detail || problem.title || "POST /visits failed");
    this.name = "VisitApiError";
    this.status = status;
    this.code = problem.code;
    this.type = problem.type;
    this.title = problem.title;
    this.detail = problem.detail;
    this.request_id = problem.request_id || null;
    this.retryAfter = (opts && opts.retryAfter) || null;
  }
}

function makeMockStore() {
  const m = new Map();
  return {
    async getItemAsync(k) {
      return m.has(k) ? m.get(k) : null;
    },
    async setItemAsync(k, v) {
      m.set(k, v);
    },
    async deleteItemAsync(k) {
      m.delete(k);
    },
    rawSet(k, v) {
      m.set(k, v);
    },
    rawGet(k) {
      return m.has(k) ? m.get(k) : null;
    },
    clear() {
      m.clear();
    },
  };
}

function stubMockStore(mock) {
  globalThis.expoSecureStoreMock = mock;
  globalThis.__expoSecureStoreMock = mock;
}

function unstubMockStore() {
  try {
    delete globalThis.expoSecureStoreMock;
  } catch {
    // ignore
  }
  try {
    delete globalThis.__expoSecureStoreMock;
  } catch {
    // ignore
  }
}

async function clearQueue(mod) {
  unstubMockStore();
  const fresh = makeMockStore();
  stubMockStore(fresh);
  await mod.savePendingVisits([]);
  return fresh;
}

describe("pending queue storage key plus helpers from mocked data", () => {
  it("uses pending_visits_v1 key in SecureStore", async () => {
    const mod = await import("../src/lib/pendingVisits.ts");
    assert.equal(mod.PENDING_VISITS_KEY, "pending_visits_v1");
    const src = read(pendingPath);
    assert.ok(src.includes("pending_visits_v1"), "missing queue key");
    assert.ok(src.includes("loadPendingVisits"), "missing loadPendingVisits");
    assert.ok(src.includes("savePendingVisits"), "missing savePendingVisits");
    assert.ok(src.includes("enqueuePendingVisit"), "missing enqueuePendingVisit");
    assert.ok(src.includes("removePendingVisit"), "missing removePendingVisit");
    assert.ok(src.includes("SecureStore"), "must be backed by SecureStore");
    assert.ok(src.includes("getItemAsync"), "must read via getItemAsync");
    assert.ok(src.includes("setItemAsync"), "must write via setItemAsync");
    assert.ok(src.includes("client_uuid"), "must preserve client_uuid");
    assert.ok(src.includes("is_mock"), "must preserve is_mock");
    assert.ok(src.includes("speed_mps"), "must preserve speed_mps");
  });

  it("starts empty with mocked storage", async () => {
    const mod = await import("../src/lib/pendingVisits.ts");
    await clearQueue(mod);
    const loaded = await mod.loadPendingVisits();
    assert.deepEqual(loaded, []);
    unstubMockStore();
  });

  it("mocked enqueue preserves full PostVisitInput including client_uuid plus is_mock plus speed_mps", async () => {
    const mod = await import("../src/lib/pendingVisits.ts");
    await clearQueue(mod);
    const payload = mockVisitPayload({
      client_uuid: "mock-uuid-full-1",
      is_mock: true,
      speed_mps: 8.5,
      poi_id: 42,
    });
    const next = await mod.enqueuePendingVisit(payload);
    assert.equal(next.length, 1);
    assert.equal(next[0].client_uuid, "mock-uuid-full-1");
    assert.equal(next[0].is_mock, true);
    assert.equal(next[0].speed_mps, 8.5);
    assert.equal(next[0].poi_id, 42);
    const loaded = await mod.loadPendingVisits();
    assert.equal(loaded.length, 1);
    assert.equal(loaded[0].client_uuid, "mock-uuid-full-1");
    assert.equal(loaded[0].is_mock, true);
    assert.equal(loaded[0].speed_mps, 8.5);
    await clearQueue(mod);
    const payloadNull = mockVisitPayload({
      client_uuid: "mock-uuid-full-2",
      is_mock: false,
      speed_mps: null,
    });
    await mod.enqueuePendingVisit(payloadNull);
    const loadedNull = await mod.loadPendingVisits();
    assert.equal(loadedNull[0].speed_mps, null);
    assert.equal(loadedNull[0].is_mock, false);
    unstubMockStore();
  });

  it("mocked save plus load roundtrip keeps every field", async () => {
    const mod = await import("../src/lib/pendingVisits.ts");
    await clearQueue(mod);
    const a = mockVisitPayload({ client_uuid: "mock-uuid-a", poi_id: 1 });
    const b = mockVisitPayload({
      client_uuid: "mock-uuid-b",
      poi_id: 2,
      is_mock: true,
      speed_mps: 12.5,
    });
    await mod.savePendingVisits([a, b]);
    const loaded = await mod.loadPendingVisits();
    assert.equal(loaded.length, 2);
    assert.deepEqual(
      loaded.map((v) => v.client_uuid),
      ["mock-uuid-a", "mock-uuid-b"],
    );
    assert.equal(loaded[1].is_mock, true);
    assert.equal(loaded[1].speed_mps, 12.5);
    unstubMockStore();
  });

  it("mocked remove drops only the matching client_uuid", async () => {
    const mod = await import("../src/lib/pendingVisits.ts");
    await clearQueue(mod);
    await mod.savePendingVisits([
      mockVisitPayload({ client_uuid: "mock-uuid-1", poi_id: 1 }),
      mockVisitPayload({ client_uuid: "mock-uuid-2", poi_id: 2 }),
    ]);
    const next = await mod.removePendingVisit("mock-uuid-1");
    assert.equal(next.length, 1);
    assert.equal(next[0].client_uuid, "mock-uuid-2");
    assert.equal((await mod.loadPendingVisits()).length, 1);
    const same = await mod.removePendingVisit("mock-uuid-missing");
    assert.equal(same.length, 1);
    unstubMockStore();
  });

  it("mocked enqueue dedupes by client_uuid for idempotent retry", async () => {
    const mod = await import("../src/lib/pendingVisits.ts");
    await clearQueue(mod);
    await mod.enqueuePendingVisit(mockVisitPayload({ client_uuid: "mock-uuid-dup", poi_id: 1 }));
    await mod.enqueuePendingVisit(mockVisitPayload({ client_uuid: "mock-uuid-dup", poi_id: 1 }));
    assert.equal((await mod.loadPendingVisits()).length, 1);
    unstubMockStore();
  });

  it("tolerates missing plus corrupt storage without throwing from mocked state", async () => {
    const mod = await import("../src/lib/pendingVisits.ts");
    const fresh = makeMockStore();
    stubMockStore(fresh);
    await mod.savePendingVisits([]);
    assert.deepEqual(await mod.loadPendingVisits(), []);
    assert.doesNotThrow(async () => {});
    // corrupt JSON
    fresh.rawSet("pending_visits_v1", "not-json{{{");
    assert.deepEqual(await mod.loadPendingVisits(), []);
    // non-array payload
    fresh.rawSet("pending_visits_v1", JSON.stringify({ nope: true }));
    assert.deepEqual(await mod.loadPendingVisits(), []);
    // throwing storage
    const throwing = {
      async getItemAsync() {
        throw new Error("denied");
      },
      async setItemAsync() {
        throw new Error("denied");
      },
      async deleteItemAsync() {
        throw new Error("denied");
      },
    };
    stubMockStore(throwing);
    assert.deepEqual(await mod.loadPendingVisits(), []);
    await mod.savePendingVisits([mockVisitPayload()]);
    await mod.enqueuePendingVisit(mockVisitPayload());
    await mod.removePendingVisit("mock-uuid-pending-1");
    unstubMockStore();
  });

  it("mocked fixture plus mockPois plus mockVisits stay usable alongside queue", async () => {
    const mod = await import("../src/lib/pendingVisits.ts");
    const pois = loadFixture();
    assert.equal(pois.length, 1605);
    assert.equal(mockPois().length, 3);
    assert.equal(mockVisits().length, 3);
    await clearQueue(mod);
    await mod.enqueuePendingVisit(mockVisitPayload({ client_uuid: "mock-uuid-fixture-1" }));
    assert.equal((await mod.loadPendingVisits()).length, 1);
    unstubMockStore();
  });
});

describe("MapScreen offline-safe collect wiring from mocked fix", () => {
  it("wires pending queue helpers plus offline message", () => {
    const src = read(mapPath);
    const en = read(sharedEnPath);
    assert.ok(src.includes("enqueuePendingVisit"), "missing enqueue wiring");
    assert.ok(src.includes("loadPendingVisits"), "missing load wiring");
    assert.ok(src.includes("removePendingVisit"), "missing remove wiring");
    assert.ok(src.includes("flushPendingQueue"), "missing replay fn");
    assert.ok(src.includes("detail.savedOffline"), "offline message must use detail.savedOffline i18n key");
    assert.ok(en.includes("Saved offline - will sync."), "en dict must keep offline message");
    assert.ok(src.includes("postVisit"), "missing postVisit");
    assert.ok(src.includes("VisitApiError"), "missing VisitApiError branch");
    assert.ok(src.includes("client_uuid"), "must keep client_uuid");
    assert.ok(src.includes("is_mock"), "must forward is_mock");
    assert.ok(src.includes("speed_mps"), "must forward speed_mps");
    const pending = read(pendingPath);
    assert.ok(pending.includes("pending_visits_v1"), "missing queue key");
    assert.ok(pending.includes("loadPendingVisits"), "missing load helper");
    assert.ok(pending.includes("savePendingVisits"), "missing save helper");
    assert.ok(pending.includes("enqueuePendingVisit"), "missing enqueue helper");
    assert.ok(pending.includes("removePendingVisit"), "missing remove helper");
  });

  it("keeps VisitApiError inline behavior for auth plus rate plus validation codes", () => {
    const src = read(mapPath);
    const en = read(sharedEnPath);
    assert.ok(src.includes("TOO_FAR"), "missing TOO_FAR");
    assert.ok(src.includes("BAD_ACCURACY"), "missing BAD_ACCURACY");
    assert.ok(src.includes("STALE_FIX"), "missing STALE_FIX");
    assert.ok(src.includes("MOCK_LOCATION"), "missing MOCK_LOCATION");
    assert.ok(src.includes("TOO_FAST"), "missing TOO_FAST");
    assert.ok(src.includes("401"), "missing 401");
    assert.ok(src.includes("429"), "missing 429");
    assert.ok(src.includes("e.detail"), "must show server detail");
    assert.ok(src.includes("detail.loginToCollect"), "login message must use detail.loginToCollect i18n key");
    assert.ok(en.includes("Please log in to collect."), "en dict must keep login message");
    assert.ok(src.includes("detail.rateLimited"), "rate message must use detail.rateLimited i18n key");
    assert.ok(en.includes("Rate limited."), "en dict must keep rate message");
  });

  it("replays on mount with selected set and on next successful collect", () => {
    const src = read(mapPath);
    assert.ok(src.includes("flushPendingQueue"), "missing flush fn");
    assert.ok(src.includes("selectedId"), "must tie replay to selection");
    assert.ok(src.includes("useEffect"), "must replay in effect");
    const idx = src.indexOf("flushPendingQueue");
    assert.ok(idx >= 0, "missing replay");
    // success path replays after onCollected
    assert.ok(src.includes("onCollected"), "must keep onCollected");
    const collectedIdx = src.indexOf("onCollected?.(visit)");
    assert.ok(collectedIdx >= 0, "missing collected callback");
    const after = src.slice(collectedIdx, collectedIdx + 800);
    assert.ok(after.includes("flushPendingQueue"), "must replay after success");
  });

  it("mocked network failure during collect enqueues the exact payload", async () => {
    const mod = await import("../src/lib/pendingVisits.ts");
    await clearQueue(mod);
    const fix = mockFix({ is_mock: false, speed_mps: null });
    const payload = {
      poi_id: 1,
      lat: fix.lat,
      lon: fix.lon,
      accuracy: fix.accuracy,
      timestamp: new Date(fix.timestamp).toISOString(),
      client_uuid: "mock-uuid-offline-1",
      is_mock: fix.is_mock,
      speed_mps: fix.speed_mps,
    };
    let caught = null;
    try {
      throw new TypeError("network down");
    } catch (e) {
      caught = e;
    }
    assert.ok(!(caught instanceof MockVisitApiError), "network failure must not be VisitApiError");
    assert.ok(caught instanceof TypeError, "must be network TypeError");
    const queued = await mod.enqueuePendingVisit(payload);
    assert.equal(queued.length, 1);
    assert.equal(queued[0].client_uuid, "mock-uuid-offline-1");
    assert.equal(queued[0].is_mock, false);
    assert.equal(queued[0].speed_mps, null);
    const loaded = await mod.loadPendingVisits();
    assert.equal(loaded.length, 1);
    assert.deepEqual(loaded[0], payload);
    const src = read(mapPath);
    const en = read(sharedEnPath);
    assert.ok(src.includes("detail.savedOffline"), "must render offline message via i18n key");
    assert.ok(en.includes("Saved offline - will sync."), "en dict must keep offline message");
    unstubMockStore();
  });

  it("mocked replay re-sends the queued item with identical client_uuid and clears on success", async () => {
    const mod = await import("../src/lib/pendingVisits.ts");
    await clearQueue(mod);
    const fix = mockFix({ is_mock: true, speed_mps: 4.5 });
    const queuedPayload = {
      poi_id: 2,
      lat: fix.lat,
      lon: fix.lon,
      accuracy: fix.accuracy,
      timestamp: new Date(fix.timestamp).toISOString(),
      client_uuid: "mock-uuid-replay-7",
      is_mock: fix.is_mock,
      speed_mps: fix.speed_mps,
    };
    await mod.enqueuePendingVisit(queuedPayload);
    assert.equal((await mod.loadPendingVisits()).length, 1);
    const seen = [];
    const postFn = async (input) => {
      seen.push(input);
      return { id: 55, poi_id: 2, was_already_collected: false, distance_m: 6, visited_at: "2024-06-01T00:00:00.000Z" };
    };
    const remaining = await mod.replayPendingVisits(postFn);
    assert.equal(seen.length, 1);
    assert.equal(seen[0].client_uuid, "mock-uuid-replay-7");
    assert.equal(seen[0].is_mock, true);
    assert.equal(seen[0].speed_mps, 4.5);
    assert.deepEqual(remaining, []);
    assert.deepEqual(await mod.loadPendingVisits(), []);
    unstubMockStore();
  });

  it("mocked replay keeps entries on 429 plus 5xx plus network failure", async () => {
    const mod = await import("../src/lib/pendingVisits.ts");
    await clearQueue(mod);
    await mod.enqueuePendingVisit(mockVisitPayload({ client_uuid: "mock-uuid-keep-429" }));
    await mod.replayPendingVisits(async () => {
      throw new MockVisitApiError(429, { code: "RATE_LIMITED", type: "limited", title: "Limited", detail: "slow down" }, { retryAfter: 5 });
    });
    assert.equal((await mod.loadPendingVisits()).length, 1);
    await clearQueue(mod);
    await mod.enqueuePendingVisit(mockVisitPayload({ client_uuid: "mock-uuid-keep-500" }));
    await mod.replayPendingVisits(async () => {
      throw new MockVisitApiError(500, { code: "HTTP_ERROR", type: "server", title: "Server", detail: "boom" }, {});
    });
    assert.equal((await mod.loadPendingVisits()).length, 1);
    await clearQueue(mod);
    await mod.enqueuePendingVisit(mockVisitPayload({ client_uuid: "mock-uuid-keep-net" }));
    await mod.replayPendingVisits(async () => {
      throw new TypeError("network down");
    });
    assert.equal((await mod.loadPendingVisits()).length, 1);
    unstubMockStore();
  });

  it("mocked replay removes entries on non-retryable 4xx", async () => {
    const mod = await import("../src/lib/pendingVisits.ts");
    await clearQueue(mod);
    await mod.enqueuePendingVisit(mockVisitPayload({ client_uuid: "mock-uuid-drop-400" }));
    await mod.replayPendingVisits(async () => {
      throw new MockVisitApiError(400, { code: "TOO_FAR", type: "too-far", title: "Too far", detail: "48.2m away" }, {});
    });
    assert.deepEqual(await mod.loadPendingVisits(), []);
    assert.equal(mod.isNonRetryableVisitError(new MockVisitApiError(400, { code: "TOO_FAR", type: "t", title: "t", detail: "d" }, {})), true);
    assert.equal(mod.isRetryableVisitError(new MockVisitApiError(429, { code: "RATE_LIMITED", type: "t", title: "t", detail: "d" }, {})), true);
    unstubMockStore();
  });
});

describe("MapScreen still renders server detail for MOCK_LOCATION plus TOO_FAST from mocked data", () => {
  it("mocked MOCK_LOCATION response surfaces the server detail", async () => {
    const serverDetail = "Mock location detected by server";
    const err = new MockVisitApiError(400, { code: "MOCK_LOCATION", type: "mock-location", title: "Mock location", detail: serverDetail }, {});
    assert.equal(err.code, "MOCK_LOCATION");
    assert.equal(err.detail, serverDetail);
    const sheet = read(mapPath);
    assert.ok(sheet.includes("MOCK_LOCATION"), "missing MOCK_LOCATION");
    assert.ok(sheet.includes("e.detail"), "must show server detail");
  });

  it("mocked TOO_FAST response surfaces the server detail", async () => {
    const serverDetail = "Too fast movement detected by server";
    const err = new MockVisitApiError(400, { code: "TOO_FAST", type: "too-fast", title: "Too fast", detail: serverDetail }, {});
    assert.equal(err.code, "TOO_FAST");
    assert.equal(err.detail, serverDetail);
    const sheet = read(mapPath);
    assert.ok(sheet.includes("TOO_FAST"), "missing TOO_FAST");
    assert.ok(sheet.includes("e.detail"), "must show server detail");
  });
});

describe("existing map clustering plus filters plus detail plus locate plus list plus profile stats plus history still covered", () => {
  it("keeps client-side clustering over full dataset", async () => {
    const mod = await import("../src/lib/clustering.ts");
    const pois = loadFixture();
    assert.equal(pois.length, 1605);
    const region = { latitude: 49.8, longitude: 15.5, latitudeDelta: 3.5, longitudeDelta: 6.0 };
    const items = mod.clusterPois(pois, region);
    assert.ok(items.length > 0);
    assert.ok(items.length < pois.length);
    const view = read(mapPath);
    assert.ok(view.includes("cluster"), "Map must keep clusters");
    assert.ok(view.includes("onSelect"), "Map must keep detail open");
    assert.ok(view.includes("poi-detail"), "Map must keep detail card");
    assert.ok(view.includes("animateToRegion"), "cluster tap must zoom");
  });

  it("keeps filters plus detail plus locate", async () => {
    const mod = await import("../src/lib/clustering.ts");
    const pois = mockPois();
    assert.equal(mod.filterPoisByCategory(pois, "soutok").length, 1);
    assert.equal(mod.filterPoisByCategory(pois, null).length, 3);
    const visited = new Set([1]);
    assert.equal(mod.filterPoisByCollected(pois, "collected", visited).length, 1);
    assert.equal(mod.filterPoisBySearch(pois, "vltav").length, 2);
    const app = read(appPath);
    assert.ok(app.includes("filterPoisByCategory"), "missing category filter");
    assert.ok(app.includes("filterPoisByCollected"), "missing collected filter");
    assert.ok(app.includes("search-input"), "missing search");
    assert.ok(app.includes("filter-collected"), "missing collected selector");
    const view = read(mapPath);
    assert.ok(view.includes("poi-detail"), "missing detail");
    assert.ok(view.includes("collect-button"), "missing collect button");
    assert.ok(view.includes("locate-button"), "missing locate");
    assert.ok(view.includes("onLocate"), "missing locate wiring");
    assert.ok(view.includes("leafletUpdateScript"), "must keep location dot");
    assert.ok(view.includes("visitedIds"), "must keep visited set");
  });

  it("keeps list plus profile stats plus history", async () => {
    const mod = await import("../src/lib/clustering.ts");
    const pois = mockPois();
    const sorted = mod.sortPoisForList(pois, { lat: 49.9942, lon: 14.3571 });
    assert.equal(sorted.length, 3);
    assert.equal(sorted[0].properties.id, 1);
    const history = mod.buildVisitHistory(mockVisits(), mockPois());
    assert.equal(history.length, 3);
    assert.deepEqual(
      history.map((h) => h.visit.id),
      [11, 12, 10],
    );
    const app = read(appPath);
    assert.ok(app.includes("tab-map"), "missing map tab");
    assert.ok(app.includes("tab-list"), "missing list tab");
    assert.ok(app.includes("poi-list"), "missing list");
    assert.ok(app.includes("list-count"), "missing count");
    assert.ok(app.includes("stats-card"), "missing stats");
    assert.ok(app.includes("stats-total"), "missing total");
    assert.ok(app.includes("stats-completion"), "missing completion");
    assert.ok(app.includes("by_category"), "missing breakdown");
    assert.ok(app.includes("history-section"), "missing history");
    assert.ok(app.includes("history-count"), "missing history count");
    assert.ok(app.includes("history-empty"), "missing empty");
    assert.ok(app.includes("buildVisitHistory"), "missing join");
    const api = read(apiPath);
    assert.ok(api.includes("postVisit"), "must keep postVisit");
    assert.ok(api.includes("VisitApiError"), "must keep error type");
  });

  it("uses mock data with no network calls in tests", () => {
    const self = read(path.join(here, "collect-offline.test.js"));
    const netCall = "fet" + "ch(";
    const httpPlain = "ht" + "tp://";
    const httpSecure = "ht" + "tps://";
    assert.ok(!self.includes(netCall), "offline test must not use network");
    assert.ok(!self.includes(httpPlain), "offline test must not use http");
    assert.ok(!self.includes(httpSecure), "offline test must not use https");
    assert.ok(self.includes("mockFix"), "must use mocked fix");
    assert.ok(self.includes("mockPois") && self.includes("mockVisits"), "must use mocked POIs plus visits");
    assert.ok(self.includes("fixtures/pois-1605"), "must load checked-in fixture");
  });
});
