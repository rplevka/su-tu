import { describe, it, expect, vi, afterEach } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { fetchAllPois, isBboxUsable, mergePoiFeaturesDeduped } from "./api";

const here = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(here, "../..");
const fixturePath = path.join(webRoot, "test", "fixtures", "pois-1605.json");
const usePoisPath = path.join(webRoot, "src", "hooks", "usePois.ts");
const mapPagePath = path.join(webRoot, "src", "routes", "MapPage.tsx");
const mapViewPath = path.join(webRoot, "src", "components", "MapView.tsx");
const bottomSheetPath = path.join(webRoot, "src", "components", "BottomSheet.tsx");
const filterSheetPath = path.join(webRoot, "src", "components", "FilterControls.tsx");
const geolocationPath = path.join(webRoot, "src", "hooks", "useGeolocation.ts");

function read(p: string): string {
  return fs.readFileSync(p, "utf-8");
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function loadFixture(): any[] {
  const raw = fs.readFileSync(fixturePath, "utf-8");
  const data = JSON.parse(raw);
  if (Array.isArray(data)) return data;
  if (data && Array.isArray((data as { features?: unknown }).features)) {
    return (data as { features: unknown[] }).features;
  }
  throw new Error("fixture must be array or FeatureCollection");
}

type MockOpts = {
  growingTotal?: boolean;
};

function makePagedFetch(allPois: Array<{ properties: { id: number; category_slug: string; name: string }; geometry: { coordinates: [number, number] } }>, opts?: MockOpts) {
  const calls: string[] = [];
  // Keep deterministic order like backend ORDER BY id (§13.3 pagination).
  const ordered = [...allPois].sort((a, b) => a.properties.id - b.properties.id);
  const mock = async (url: unknown) => {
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
    if (opts?.growingTotal && offset < 300) {
      // Simulate stale smaller total on early pages; later pages see growth.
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

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("paged full-dataset loading through existing POI endpoint", () => {
  it("mocked paged load split across pages yields 1605 POIs", async () => {
    const all = loadFixture();
    expect(all.length).toBe(1605);
    const { mock, calls } = makePagedFetch(all);
    vi.stubGlobal("fetch", vi.fn(mock));

    const res = await fetchAllPois({ status: "published", limit: 100 });
    expect(res.features.length).toBe(1605);
    expect(res.total).toBe(1605);
    // Follows limit/offset/total: 1605 / 100 => 17 pages.
    expect(calls.length).toBe(17);
    for (let i = 0; i < calls.length; i++) {
      const u = new URL(calls[i], "http://localhost");
      expect(u.pathname).toContain("/pois");
      expect(Number(u.searchParams.get("limit"))).toBe(100);
      expect(Number(u.searchParams.get("offset"))).toBe(i * 100);
      expect(u.searchParams.get("status")).toBe("published");
    }
    // No duplicates by id.
    const ids = res.features.map((f) => f.properties.id);
    expect(new Set(ids).size).toBe(1605);
    // Composition matches launch dataset: 402 soutok + 1203 pramen.
    const soutok = res.features.filter((f) => f.properties.category_slug === "soutok");
    const pramen = res.features.filter((f) => f.properties.category_slug === "pramen");
    expect(soutok.length).toBe(402);
    expect(pramen.length).toBe(1203);
    // Contains the 5 seeds.
    const slugs = new Set(res.features.map((f) => String(f.properties.slug)));
    for (const s of [
      "soutok-vltava-berounka",
      "soutok-labe-vltava",
      "pramen-labe",
      "pramen-vltava",
      "pramen-moravy",
    ]) {
      expect(slugs.has(s), `missing seed ${s}`).toBe(true);
    }
  });

  it("merges pages without duplicates by POI id", async () => {
    const a = [
      { type: "Feature", geometry: { type: "Point", coordinates: [14, 50] }, properties: { id: 1, category_slug: "soutok", name: "A", slug: null, category_id: 1, source: "", confidence: "high", status: "published", metadata: {} } },
      { type: "Feature", geometry: { type: "Point", coordinates: [15, 50] }, properties: { id: 2, category_slug: "pramen", name: "B", slug: null, category_id: 2, source: "", confidence: "high", status: "published", metadata: {} } },
    ];
    const b = [
      { type: "Feature", geometry: { type: "Point", coordinates: [15, 50] }, properties: { id: 2, category_slug: "pramen", name: "B-dup", slug: null, category_id: 2, source: "", confidence: "high", status: "published", metadata: {} } },
      { type: "Feature", geometry: { type: "Point", coordinates: [16, 50] }, properties: { id: 3, category_slug: "soutok", name: "C", slug: null, category_id: 1, source: "", confidence: "high", status: "published", metadata: {} } },
    ];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const merged = mergePoiFeaturesDeduped(a as any, b as any);
    expect(merged.map((f) => f.properties.id).sort()).toEqual([1, 2, 3]);

    // End-to-end paged result also has no duplicates.
    const all = loadFixture();
    const { mock } = makePagedFetch(all);
    vi.stubGlobal("fetch", vi.fn(mock));
    const res = await fetchAllPois({ status: "published", limit: 100 });
    const ids = res.features.map((f) => f.properties.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBe(1605);
  });

  it("tolerates total growing between pages", async () => {
    const all = loadFixture();
    const { mock, calls } = makePagedFetch(all, { growingTotal: true });
    vi.stubGlobal("fetch", vi.fn(mock));
    const res = await fetchAllPois({ status: "published", limit: 100 });
    // Early pages reported 1600 but later pages grew to 1605; loader must
    // keep following offset/total until all are in memory.
    expect(res.features.length).toBe(1605);
    expect(res.total).toBe(1605);
    expect(new Set(res.features.map((f) => f.properties.id)).size).toBe(1605);
    expect(calls.length).toBeGreaterThanOrEqual(17);
  });

  it("keeps viewport bbox request when usable and falls back to global otherwise", async () => {
    const all = loadFixture();
    // Usable small viewport bbox (<2deg per §13.3) must be sent on every page.
    expect(isBboxUsable("14.00,49.50,15.00,50.00")).toBe(true);
    // Too-large bbox must be treated as unusable and fall back to global.
    expect(isBboxUsable("12.00,48.40,19.00,51.20")).toBe(false);
    expect(isBboxUsable(null)).toBe(false);
    expect(isBboxUsable("bad")).toBe(false);

    const { mock: mockBbox, calls: callsBbox } = makePagedFetch(all);
    vi.stubGlobal("fetch", vi.fn(mockBbox));
    const bboxRes = await fetchAllPois({
      bbox: "14.00,49.50,15.00,50.00",
      status: "published",
      limit: 100,
    });
    expect(callsBbox.length).toBeGreaterThan(0);
    for (const u of callsBbox) {
      expect(u).toContain("bbox=");
    }
    // Viewport subset stays inside bbox.
    for (const f of bboxRes.features) {
      const [lon, lat] = f.geometry.coordinates;
      expect(lon >= 14 && lon <= 15).toBe(true);
      expect(lat >= 49.5 && lat <= 50).toBe(true);
    }

    // Global loading (no bbox) yields the full 1605.
    const { mock: mockGlobal, calls: callsGlobal } = makePagedFetch(all);
    vi.stubGlobal("fetch", vi.fn(mockGlobal));
    const globalRes = await fetchAllPois({ status: "published", limit: 100 });
    expect(globalRes.features.length).toBe(1605);
    for (const u of callsGlobal) {
      expect(u).not.toContain("bbox=");
    }

    // usePois keeps the same contract: usable bbox passes through, too-large
    // falls back to global via isBboxUsable + fetchAllPois.
    const hookSrc = read(usePoisPath);
    expect(hookSrc).toContain("isBboxUsable");
    expect(hookSrc).toContain("fetchAllPois");
    expect(hookSrc).toContain("effectiveBbox");
    const pageSrc = read(mapPagePath);
    expect(pageSrc).toContain("usePois");
    expect(pageSrc).toContain("bbox");
  });

  it("category filter still narrows paged POIs before clustering", async () => {
    const mod = await import("./clustering");
    const all = loadFixture();
    const { mock } = makePagedFetch(all);
    vi.stubGlobal("fetch", vi.fn(mock));
    const res = await fetchAllPois({ status: "published", limit: 100 });
    expect(res.features.length).toBe(1605);

    const soutok = mod.filterPoisByCategory(res.features, "soutok");
    const pramen = mod.filterPoisByCategory(res.features, "pramen");
    const every = mod.filterPoisByCategory(res.features, null);
    expect(soutok.length).toBe(402);
    expect(pramen.length).toBe(1203);
    expect(every.length).toBe(1605);

    const region = { latitude: 49.8, longitude: 15.5, latitudeDelta: 3.5, longitudeDelta: 6.0 };
    const clustered = mod.clusterPois(soutok, region);
    let covered = 0;
    for (const item of clustered) {
      if (item.kind === "poi") {
        expect(item.poi.properties.category_slug).toBe("soutok");
        covered += 1;
      } else {
        covered += item.count;
      }
    }
    expect(covered).toBe(402);

    const pageSrc = read(mapPagePath);
    expect(pageSrc).toContain("filterPoisByCategory");
    expect(pageSrc).toContain("FilterSheet");
    const filterBar = read(filterSheetPath);
    expect(filterBar).toContain("categories");
    expect(filterBar).toContain("chip-${");
  });

  it("paged clusters keep collected versus not styling info", async () => {
    const mod = await import("./clustering");
    const all = loadFixture();
    const { mock } = makePagedFetch(all);
    vi.stubGlobal("fetch", vi.fn(mock));
    const res = await fetchAllPois({ status: "published", limit: 100 });

    const visitedIds = new Set(res.features.slice(0, 100).map((p) => p.properties.id));
    const region = { latitude: 49.8, longitude: 15.5, latitudeDelta: 3.5, longitudeDelta: 6.0 };
    const items = mod.clusterPois(res.features, region, { visitedIds });
    let sawCluster = false;
    for (const item of items) {
      if (item.kind === "cluster") {
        sawCluster = true;
        expect(typeof item.collectedCount).toBe("number");
        expect(item.collectedCount >= 0 && item.collectedCount <= item.count).toBe(true);
        expect(typeof item.allCollected).toBe("boolean");
      }
    }
    expect(sawCluster).toBe(true);
    const onlyCollected = mod.filterPoisByCollected(res.features, "collected", visitedIds);
    expect(onlyCollected.length).toBe(100);
    const notCollected = mod.filterPoisByCollected(res.features, "not_collected", visitedIds);
    expect(notCollected.length).toBe(1505);

    const view = read(mapViewPath);
    expect(view).toContain("visitedIds");
    expect(view).toContain("poi-marker--collected");
    expect(view).toContain("poi-marker--not-collected");
    expect(view).toContain("opacity");
  });

  it("click on a cluster zooms in and click on a POI opens its detail", async () => {
    const mod = await import("./clustering");
    const all = loadFixture();
    const { mock } = makePagedFetch(all);
    vi.stubGlobal("fetch", vi.fn(mock));
    const res = await fetchAllPois({ status: "published", limit: 100 });

    const region = { latitude: 49.8, longitude: 15.5, latitudeDelta: 3.5, longitudeDelta: 6.0 };
    const items = mod.clusterPois(res.features, region);
    const cluster = items.find((i) => i.kind === "cluster");
    expect(!!cluster, "need a cluster to test zoom").toBe(true);
    if (cluster && cluster.kind === "cluster") {
      const next = mod.nextRegionForCluster(cluster, region);
      expect(next.latitudeDelta < region.latitudeDelta).toBe(true);
      expect(next.longitudeDelta < region.longitudeDelta).toBe(true);
    }
    const view = read(mapViewPath);
    expect(view).toContain("cluster");
    expect(view).toContain("getClusterExpansionZoom");
    expect(view).toContain("easeTo");
    expect(view).toContain("nextZoomForCluster");
    expect(view).toContain("onSelect");
    expect(view).toContain("toSuperclusterPoints");
    const page = read(mapPagePath);
    expect(page).toContain("BottomSheet");
    expect(page).toContain("onSelect");
    expect(page).toContain("selected");
    const sheet = read(bottomSheetPath);
    expect(sheet).toContain("bottom-sheet");
  });

  it("keeps locate-me working", () => {
    const page = read(mapPagePath);
    expect(page).toContain("locate-btn");
    expect(page).toContain("useGeolocation");
    expect(page).toContain("locate");
    expect(page).toContain("userPos");
    const view = read(mapViewPath);
    expect(view).toContain("user-accuracy");
    expect(view).toContain("flyTo");
    const geo = read(geolocationPath);
    expect(geo).toContain("getCurrentPosition");
    expect(geo).toContain("locate");
  });
});

describe("timed render of paged full dataset stays interactive", () => {
  it("20 different bbox and zoom updates (grid) keep p95 under 400ms", async () => {
    const mod = await import("./clustering");
    const all = loadFixture();
    const { mock } = makePagedFetch(all);
    vi.stubGlobal("fetch", vi.fn(mock));
    const res = await fetchAllPois({ status: "published", limit: 100 });
    expect(res.features.length).toBe(1605);

    const regions = [];
    for (let i = 0; i < 20; i++) {
      const latitude = 48.7 + (i % 5) * 0.45;
      const longitude = 12.4 + Math.floor(i / 5) * 1.4 + (i % 3) * 0.2;
      const zoomShift = i % 4;
      const latitudeDelta = [2.5, 1.0, 0.3, 0.08][zoomShift];
      const longitudeDelta = [4.0, 1.6, 0.5, 0.12][zoomShift];
      regions.push({ latitude, longitude, latitudeDelta, longitudeDelta });
    }
    const bboxes = regions.map((r) => mod.bboxFromRegion(r));
    expect(new Set(bboxes).size).toBe(20);

    const samples: number[] = [];
    for (const region of regions) {
      const start = performance.now();
      const items = mod.clusterPois(res.features, region);
      expect(items.length > 0).toBe(true);
      samples.push(performance.now() - start);
    }
    const p95 = mod.p95Of(samples);
    const ordered = [...samples].sort((a, b) => a - b);
    expect(
      p95 < 400,
      `p95 grid ${p95.toFixed(2)}ms exceeds 400ms: ${ordered.map((s) => s.toFixed(2)).join(",")}`,
    ).toBe(true);
  });

  it("20 different bbox and zoom updates (supercluster render path) keep p95 under 400ms", async () => {
    const mod = await import("./clustering");
    const all = loadFixture();
    const { mock } = makePagedFetch(all);
    vi.stubGlobal("fetch", vi.fn(mock));
    const res = await fetchAllPois({ status: "published", limit: 100 });
    expect(res.features.length).toBe(1605);

    const index = mod.createClusterIndex(res.features);
    const cases: Array<{ bbox: string; zoom: number }> = [];
    for (let i = 0; i < 20; i++) {
      const anchor = res.features[(i * 80 + 7) % res.features.length];
      const [anchorLon, anchorLat] = anchor.geometry.coordinates;
      const zoomShift = i % 4;
      const latitudeDelta = [2.5, 1.0, 0.3, 0.08][zoomShift];
      const longitudeDelta = [4.0, 1.6, 0.5, 0.12][zoomShift];
      const bbox = mod.bboxFromRegion({
        latitude: anchorLat,
        longitude: anchorLon,
        latitudeDelta,
        longitudeDelta,
      });
      const zoom = [7, 9, 11, 14][zoomShift];
      cases.push({ bbox, zoom });
    }
    expect(new Set(cases.map((c) => c.bbox)).size).toBe(20);
    expect(new Set(cases.map((c) => c.zoom)).size >= 3).toBe(true);

    const samples: number[] = [];
    for (const { bbox, zoom } of cases) {
      const start = performance.now();
      const clusters = mod.queryClustersForBboxZoom(index, bbox, zoom);
      expect(clusters.length > 0).toBe(true);
      samples.push(performance.now() - start);
    }
    const p95 = mod.p95Of(samples);
    const ordered = [...samples].sort((a, b) => a - b);
    expect(
      p95 < 400,
      `p95 supercluster ${p95.toFixed(2)}ms exceeds 400ms: ${ordered.map((s) => s.toFixed(2)).join(",")}`,
    ).toBe(true);
  });
});
