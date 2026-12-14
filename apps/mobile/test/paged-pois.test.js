import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const mobileRoot = path.resolve(here, "..");
const fixturePath = path.join(here, "fixtures", "pois-1605.json");
const pagedPath = path.join(mobileRoot, "src", "lib", "pagedPois.ts");
const apiPath = path.join(mobileRoot, "src", "lib", "api.ts");
const appPath = path.join(mobileRoot, "src", "App.tsx");
const mapPath = path.join(mobileRoot, "src", "screens", "MapScreen.tsx");
const clusteringPath = path.join(mobileRoot, "src", "lib", "clustering.ts");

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

function makePagedFetch(allPois, opts) {
  const calls = [];
  const ordered = [...allPois].sort((a, b) => a.properties.id - b.properties.id);
  const mock = async (url) => {
    const u = String(url);
    calls.push(u);
    const parsed = new URL(u, "http://localhost");
    const limit = Number(parsed.searchParams.get("limit") ?? "100");
    const offset = Number(parsed.searchParams.get("offset") ?? "0");
    const category = parsed.searchParams.get("category");
    const search = parsed.searchParams.get("search");
    const bbox = parsed.searchParams.get("bbox");

    let filtered = ordered;
    if (category) {
      filtered = filtered.filter((p) => p.properties.category_slug === category);
    }
    if (search) {
      const s = search.toLowerCase();
      filtered = filtered.filter((p) => String(p.properties.name).toLowerCase().includes(s));
    }
    if (bbox) {
      const parts = bbox.split(",").map(Number);
      if (parts.length === 4 && parts.every((n) => !Number.isNaN(n))) {
        const [minLon, minLat, maxLon, maxLat] = parts;
        filtered = filtered.filter((p) => {
          const [lon, lat] = p.geometry.coordinates;
          return lon >= minLon && lon <= maxLon && lat >= minLat && lat <= maxLat;
        });
      }
    }

    let total = filtered.length;
    if (opts && opts.growingTotal && offset < 300) {
      total = Math.min(total, 1600);
    }

    const slice = filtered.slice(offset, offset + limit);
    const body = {
      type: "FeatureCollection",
      features: slice,
      total,
      limit,
      offset,
    };
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };
  return { mock, calls };
}

async function withMockFetch(mock, fn) {
  const prev = globalThis.fetch;
  globalThis.fetch = mock;
  try {
    return await fn();
  } finally {
    globalThis.fetch = prev;
  }
}

describe("paged full-dataset loading through existing POI endpoint", () => {
  it("mocked paged load split across pages yields 1605 POIs", async () => {
    const mod = await import("../src/lib/pagedPois.ts");
    assert.equal(typeof mod.fetchAllPois, "function");
    assert.equal(typeof mod.mergePoiFeaturesDeduped, "function");
    const all = loadFixture();
    assert.equal(all.length, 1605);
    const { mock, calls } = makePagedFetch(all);
    const res = await withMockFetch(mock, () =>
      mod.fetchAllPois({ status: "published", limit: 100 }),
    );
    assert.equal(res.features.length, 1605);
    assert.equal(res.total, 1605);
    assert.equal(calls.length, 17);
    for (let i = 0; i < calls.length; i++) {
      const u = new URL(calls[i], "http://localhost");
      assert.ok(u.pathname.includes("/pois"), `missing /pois in ${calls[i]}`);
      assert.equal(Number(u.searchParams.get("limit")), 100);
      assert.equal(Number(u.searchParams.get("offset")), i * 100);
      assert.equal(u.searchParams.get("status"), "published");
    }
    const ids = res.features.map((f) => f.properties.id);
    assert.equal(new Set(ids).size, 1605);
    const soutok = res.features.filter((f) => f.properties.category_slug === "soutok");
    const pramen = res.features.filter((f) => f.properties.category_slug === "pramen");
    assert.equal(soutok.length, 402);
    assert.equal(pramen.length, 1203);
    const slugs = new Set(res.features.map((f) => String(f.properties.slug)));
    for (const s of [
      "soutok-vltava-berounka",
      "soutok-labe-vltava",
      "pramen-labe",
      "pramen-vltava",
      "pramen-moravy",
    ]) {
      assert.ok(slugs.has(s), `missing seed ${s}`);
    }
  });

  it("merges pages without duplicates by POI id", async () => {
    const mod = await import("../src/lib/pagedPois.ts");
    const a = [
      { type: "Feature", geometry: { type: "Point", coordinates: [14, 50] }, properties: { id: 1, category_slug: "soutok", name: "A" } },
      { type: "Feature", geometry: { type: "Point", coordinates: [15, 50] }, properties: { id: 2, category_slug: "pramen", name: "B" } },
    ];
    const b = [
      { type: "Feature", geometry: { type: "Point", coordinates: [15, 50] }, properties: { id: 2, category_slug: "pramen", name: "B-dup" } },
      { type: "Feature", geometry: { type: "Point", coordinates: [16, 50] }, properties: { id: 3, category_slug: "soutok", name: "C" } },
    ];
    const merged = mod.mergePoiFeaturesDeduped(a, b);
    assert.deepEqual(merged.map((f) => f.properties.id).sort(), [1, 2, 3]);

    const all = loadFixture();
    const { mock } = makePagedFetch(all);
    const res = await withMockFetch(mock, () =>
      mod.fetchAllPois({ status: "published", limit: 100 }),
    );
    const ids = res.features.map((f) => f.properties.id);
    assert.equal(new Set(ids).size, ids.length);
    assert.equal(ids.length, 1605);

    const t = read(apiPath);
    assert.ok(t.includes("mergePoiFeaturesDeduped"), "api must export dedupe helper");
    assert.ok(t.includes("fetchAllPois"), "api must export paged loader");
  });

  it("tolerates total growing between pages", async () => {
    const mod = await import("../src/lib/pagedPois.ts");
    const all = loadFixture();
    const { mock, calls } = makePagedFetch(all, { growingTotal: true });
    const res = await withMockFetch(mock, () =>
      mod.fetchAllPois({ status: "published", limit: 100 }),
    );
    assert.equal(res.features.length, 1605);
    assert.equal(res.total, 1605);
    assert.equal(new Set(res.features.map((f) => f.properties.id)).size, 1605);
    assert.ok(calls.length >= 17, `expected >=17 pages got ${calls.length}`);
  });

  it("loads the visible bbox and caps wide views", async () => {
    const mod = await import("../src/lib/pagedPois.ts");
    const api = read(apiPath);
    assert.ok(api.includes("isBboxUsable"), "api must keep bbox guard");
    const app = read(appPath);
    assert.ok(app.includes("isDetailedViewport"), "App must use the viewport policy");
    assert.ok(!app.includes("onPage"), "App must swap pages only when complete");
    assert.ok(app.includes("maxPages"), "App must cap wide viewport paging");
    assert.ok(!app.includes("effectiveBbox"), "App must not fall back to a global load");
    assert.ok(app.includes("fetchAllPois"), "App must load via paged endpoint");
    assert.ok(api.includes("fetchAllPois"), "api must export fetchAllPois");

    const all = loadFixture();
    const { mock: mockBbox, calls: callsBbox } = makePagedFetch(all);
    const bboxRes = await withMockFetch(mockBbox, () =>
      mod.fetchAllPois({ bbox: "14.00,49.50,15.00,50.00", status: "published", limit: 100 }),
    );
    assert.ok(callsBbox.length > 0);
    for (const u of callsBbox) {
      assert.ok(u.includes("bbox="), `missing bbox in ${u}`);
    }
    for (const f of bboxRes.features) {
      const [lon, lat] = f.geometry.coordinates;
      assert.ok(lon >= 14 && lon <= 15, `lon out of bbox ${lon}`);
      assert.ok(lat >= 49.5 && lat <= 50, `lat out of bbox ${lat}`);
    }

    const { mock: mockGlobal, calls: callsGlobal } = makePagedFetch(all);
    const globalRes = await withMockFetch(mockGlobal, () =>
      mod.fetchAllPois({ status: "published", limit: 100 }),
    );
    assert.equal(globalRes.features.length, 1605);
    for (const u of callsGlobal) {
      assert.ok(!u.includes("bbox="), `global must omit bbox: ${u}`);
    }
  });

  it("category filter still narrows paged POIs before clustering", async () => {
    const paged = await import("../src/lib/pagedPois.ts");
    const cluster = await import("../src/lib/clustering.ts");
    const all = loadFixture();
    const { mock } = makePagedFetch(all);
    const res = await withMockFetch(mock, () =>
      paged.fetchAllPois({ status: "published", limit: 100 }),
    );
    assert.equal(res.features.length, 1605);
    const soutok = cluster.filterPoisByCategory(res.features, "soutok");
    const pramen = cluster.filterPoisByCategory(res.features, "pramen");
    const every = cluster.filterPoisByCategory(res.features, null);
    assert.equal(soutok.length, 402);
    assert.equal(pramen.length, 1203);
    assert.equal(every.length, 1605);
    const region = { latitude: 49.8, longitude: 15.5, latitudeDelta: 3.5, longitudeDelta: 6.0 };
    const clustered = cluster.clusterPois(soutok, region);
    let covered = 0;
    for (const item of clustered) {
      if (item.kind === "poi") {
        assert.equal(item.poi.properties.category_slug, "soutok");
        covered += 1;
      } else {
        covered += item.count;
      }
    }
    assert.equal(covered, 402);
    const app = read(appPath);
    assert.ok(app.includes("activeCategory"), "App must keep category filter");
    assert.ok(app.includes("filteredPois"), "App must keep filtered list");
    const view = read(mapPath);
    assert.ok(view.includes("activeCategory") || view.includes("category"), "MapScreen must keep category chips");
  });

  it("paged clusters keep collected versus not styling info", async () => {
    const paged = await import("../src/lib/pagedPois.ts");
    const cluster = await import("../src/lib/clustering.ts");
    const all = loadFixture();
    const { mock } = makePagedFetch(all);
    const res = await withMockFetch(mock, () =>
      paged.fetchAllPois({ status: "published", limit: 100 }),
    );
    const visitedIds = new Set(res.features.slice(0, 100).map((p) => p.properties.id));
    const region = { latitude: 49.8, longitude: 15.5, latitudeDelta: 3.5, longitudeDelta: 6.0 };
    const items = cluster.clusterPois(res.features, region, { visitedIds });
    let sawCluster = false;
    for (const item of items) {
      if (item.kind === "cluster") {
        sawCluster = true;
        assert.equal(typeof item.collectedCount, "number");
        assert.ok(item.collectedCount >= 0 && item.collectedCount <= item.count);
        assert.equal(typeof item.allCollected, "boolean");
      }
    }
    assert.ok(sawCluster, "wide region must produce clusters");
    const t = read(mapPath);
    assert.ok(t.includes("visitedIds"), "MapScreen must keep visitedIds set");
    assert.ok(t.includes("opacity"), "MapScreen must keep collected dimming via opacity");
  });

  it("tap on cluster zooms in and tap on POI opens its detail", async () => {
    const paged = await import("../src/lib/pagedPois.ts");
    const cluster = await import("../src/lib/clustering.ts");
    const all = loadFixture();
    const { mock } = makePagedFetch(all);
    const res = await withMockFetch(mock, () =>
      paged.fetchAllPois({ status: "published", limit: 100 }),
    );
    const region = { latitude: 49.8, longitude: 15.5, latitudeDelta: 3.5, longitudeDelta: 6.0 };
    const items = cluster.clusterPois(res.features, region);
    const found = items.find((i) => i.kind === "cluster");
    assert.ok(found, "need a cluster to test zoom");
    const next = cluster.nextRegionForCluster(found, region);
    assert.ok(next.latitudeDelta < region.latitudeDelta, "cluster tap must zoom in lat");
    assert.ok(next.longitudeDelta < region.longitudeDelta, "cluster tap must zoom in lon");
    const t = read(mapPath);
    assert.ok(t.includes("cluster"), "MapScreen must render clusters");
    assert.ok(t.includes("onSelect"), "MapScreen must keep POI tap opening detail via onSelect");
    assert.ok(t.includes("poi-detail"), "MapScreen must keep poi-detail card");
    assert.ok(t.includes("animateToRegion"), "cluster tap must animate map to zoom in");
  });

  it("keeps locate-me plus List and Profile tabs working", () => {
    const map = read(mapPath);
    assert.ok(map.includes("locate-button"), "missing locate-button testID");
    assert.ok(map.includes("onLocate"), "missing onLocate wiring");
    assert.ok(map.includes("leafletUpdateScript"), "must keep user location dot");
    const app = read(appPath);
    assert.ok(app.includes("tab-map"), "missing tab-map");
    assert.ok(app.includes("tab-list"), "missing tab-list");
    assert.ok(app.includes("settings-profile"), "missing settings-profile");
    assert.ok(app.includes("FlatList") || app.includes("filteredPois"), "List must show filtered POIs");
    assert.ok(app.includes("filteredPois"), "missing shared filtered state");
    assert.ok(app.includes("profile-screen"), "missing profile-screen");
    assert.ok(app.includes("stats-card"), "missing stats-card");
    assert.ok(app.includes("login-hint"), "missing login-hint");
  });
});

describe("timed render of paged full dataset stays interactive", () => {
  it("20 different bbox and region updates keep p95 under 400ms", async () => {
    const paged = await import("../src/lib/pagedPois.ts");
    const cluster = await import("../src/lib/clustering.ts");
    const all = loadFixture();
    const { mock } = makePagedFetch(all);
    const res = await withMockFetch(mock, () =>
      paged.fetchAllPois({ status: "published", limit: 100 }),
    );
    assert.equal(res.features.length, 1605);

    const regions = [];
    for (let i = 0; i < 20; i++) {
      const latitude = 48.7 + (i % 5) * 0.45;
      const longitude = 12.4 + Math.floor(i / 5) * 1.4 + (i % 3) * 0.2;
      const zoomShift = i % 4;
      const latitudeDelta = [2.5, 1.0, 0.3, 0.08][zoomShift];
      const longitudeDelta = [4.0, 1.6, 0.5, 0.12][zoomShift];
      regions.push({ latitude, longitude, latitudeDelta, longitudeDelta });
    }
    const bboxes = regions.map((r) => cluster.bboxFromRegion(r));
    assert.equal(new Set(bboxes).size, 20, "each update must use a different bbox");
    const deltas = new Set(regions.map((r) => `${r.latitudeDelta}x${r.longitudeDelta}`));
    assert.ok(deltas.size >= 3, "must cover different zooms");

    const samples = [];
    for (const region of regions) {
      const start = performance.now();
      const filtered = cluster.filterPoisByCategory(res.features, null);
      const items = cluster.clusterPois(filtered, region);
      assert.ok(items.length > 0);
      samples.push(performance.now() - start);
    }
    const ordered = [...samples].sort((a, b) => a - b);
    const idx = Math.max(0, Math.ceil(0.95 * ordered.length) - 1);
    const p95 = ordered[idx];
    assert.ok(p95 < 400, `p95 render ${p95.toFixed(2)}ms exceeds 400ms: ${ordered.map((s) => s.toFixed(2)).join(",")}`);
  });
});
