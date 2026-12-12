import { describe, it, expect, afterEach, vi } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { buildVisitHistory } from "./clustering";

const here = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(here, "../..");
const fixturePath = path.join(webRoot, "test", "fixtures", "pois-1605.json");
const clusteringPath = path.join(here, "clustering.ts");
const mapViewPath = path.join(webRoot, "src", "components", "MapView.tsx");
const mapPagePath = path.join(webRoot, "src", "routes", "MapPage.tsx");
const bottomSheetPath = path.join(webRoot, "src", "components", "BottomSheet.tsx");
const filterBarPath = path.join(webRoot, "src", "components", "FilterBar.tsx");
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

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("launch fixture 1605 from checked-in file with no network", () => {
  it("fixture file exists under test/fixtures", () => {
    expect(fs.existsSync(fixturePath), `missing ${fixturePath}`).toBe(true);
  });

  it("clustering helper exists", () => {
    expect(fs.existsSync(clusteringPath), `missing ${clusteringPath}`).toBe(true);
  });

  it("loads 1605 POIs made of 400 plus 1200 plus 5 seeds", async () => {
    const pois = loadFixture();
    expect(pois.length).toBe(1605);
    const soutok = pois.filter((p) => p.properties.category_slug === "soutok");
    const pramen = pois.filter((p) => p.properties.category_slug === "pramen");
    expect(soutok.length).toBe(402);
    expect(pramen.length).toBe(1203);
    expect(soutok.length + pramen.length).toBe(1605);
  });

  it("contains the existing 5 seeds by slug", () => {
    const pois = loadFixture();
    const slugs = new Set(pois.map((p) => String(p.properties.slug)));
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

  it("all POIs are valid GeoJSON points inside Czechia with published status", () => {
    const pois = loadFixture();
    const seen = new Set<number>();
    for (const p of pois) {
      expect(p.type).toBe("Feature");
      expect(p.geometry.type).toBe("Point");
      const [lon, lat] = p.geometry.coordinates as [number, number];
      expect(lon >= 12.0 && lon <= 19.0, `lon out of CZ ${lon}`).toBe(true);
      expect(lat >= 48.4 && lat <= 51.2, `lat out of CZ ${lat}`).toBe(true);
      expect(p.properties.status).toBe("published");
      expect(p.properties.name && String(p.properties.name).length > 0).toBe(true);
      expect(seen.has(p.properties.id), `duplicate id ${p.properties.id}`).toBe(false);
      seen.add(p.properties.id);
    }
    expect(seen.size).toBe(1605);
  });

  it("uses no network calls to load fixture", () => {
    const self = read(path.join(here, "clustering.test.ts"));
    const fetchCall = "fet" + "ch(";
    const httpPlain = "ht" + "tp://";
    const httpSecure = "ht" + "tps://";
    expect(self.includes(fetchCall), "clustering test must not use network fetch").toBe(false);
    // allow mapy.cz link builder references elsewhere, but this test file must not fetch
    expect(self.includes(httpPlain), "clustering test must not use http").toBe(false);
    expect(self.includes(httpSecure), "clustering test must not use https").toBe(false);
    expect(self.includes("fixtures/pois-1605")).toBe(true);
  });
});

describe("client-side clustering over full dataset", () => {
  it("clustering module exports pure helpers", async () => {
    const mod = await import("./clustering");
    expect(typeof mod.clusterPois).toBe("function");
    expect(typeof mod.filterPoisByCategory).toBe("function");
    expect(typeof mod.filterPoisByCollected).toBe("function");
    expect(typeof mod.nextRegionForCluster).toBe("function");
    expect(typeof mod.bboxFromRegion).toBe("function");
    expect(typeof mod.createClusterIndex).toBe("function");
  });

  it("wide region clusters launch volume without losing POIs", async () => {
    const mod = await import("./clustering");
    const pois = loadFixture();
    const region = {
      latitude: 49.8,
      longitude: 15.5,
      latitudeDelta: 3.5,
      longitudeDelta: 6.0,
    };
    const items = mod.clusterPois(pois, region);
    const singles = items.filter((i) => i.kind === "poi");
    const clusters = items.filter((i) => i.kind === "cluster");
    expect(clusters.length > 0, "wide region must produce clusters").toBe(true);
    let covered = singles.length;
    for (const c of clusters) {
      if (c.kind !== "cluster") continue;
      expect(c.count > 1, "cluster must hold more than one POI").toBe(true);
      expect(c.memberIds.length).toBe(c.count);
      covered += c.count;
    }
    expect(covered).toBe(pois.length);
    expect(items.length < pois.length, "clustering must reduce marker count").toBe(true);
  });

  it("tight zoom resolves to mostly single markers", async () => {
    const mod = await import("./clustering");
    const pois = loadFixture();
    const region = {
      latitude: 49.9942,
      longitude: 14.3571,
      latitudeDelta: 0.05,
      longitudeDelta: 0.05,
    };
    const items = mod.clusterPois(pois, region);
    const singles = items.filter((i) => i.kind === "poi");
    const clusters = items.filter((i) => i.kind === "cluster");
    expect(singles.length > clusters.length, "tight zoom must favor singles").toBe(true);
  });

  it("category filter still narrows POIs before clustering", async () => {
    const mod = await import("./clustering");
    const pois = loadFixture();
    const soutok = mod.filterPoisByCategory(pois, "soutok");
    const pramen = mod.filterPoisByCategory(pois, "pramen");
    const all = mod.filterPoisByCategory(pois, null);
    expect(soutok.length).toBe(402);
    expect(pramen.length).toBe(1203);
    expect(all.length).toBe(1605);
    const region = {
      latitude: 49.8,
      longitude: 15.5,
      latitudeDelta: 3.5,
      longitudeDelta: 6.0,
    };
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
    // MapPage must wire the helper so the UI filter stays client-side.
    const page = read(mapPagePath);
    expect(page.includes("filterPoisByCategory")).toBe(true);
    expect(page.includes("FilterBar")).toBe(true);
    const filterBar = read(filterBarPath);
    expect(filterBar.includes("chip-soutok")).toBe(true);
    expect(filterBar.includes("chip-pramen")).toBe(true);
  });

  it("clusters keep collected versus not styling info", async () => {
    const mod = await import("./clustering");
    const pois = loadFixture();
    const visitedIds = new Set(pois.slice(0, 100).map((p) => p.properties.id as number));
    const region = {
      latitude: 49.8,
      longitude: 15.5,
      latitudeDelta: 3.5,
      longitudeDelta: 6.0,
    };
    const items = mod.clusterPois(pois, region, { visitedIds });
    let sawPartial = false;
    for (const item of items) {
      if (item.kind === "cluster") {
        expect(typeof item.collectedCount).toBe("number");
        expect(item.collectedCount >= 0 && item.collectedCount <= item.count).toBe(true);
        expect(typeof item.allCollected).toBe("boolean");
        if (item.collectedCount > 0 && !item.allCollected) sawPartial = true;
      }
    }
    expect(sawPartial || items.some((i) => i.kind === "cluster")).toBe(true);
    // collected filter helper keeps styling inputs pure.
    const onlyCollected = mod.filterPoisByCollected(pois, "collected", visitedIds);
    expect(onlyCollected.length).toBe(100);
    const notCollected = mod.filterPoisByCollected(pois, "not_collected", visitedIds);
    expect(notCollected.length).toBe(1505);
    // MapView must keep collected vs not styling.
    const view = read(mapViewPath);
    expect(view.includes("visitedIds")).toBe(true);
    expect(view.includes("poi-marker--collected")).toBe(true);
    expect(view.includes("poi-marker--not-collected")).toBe(true);
    expect(view.includes("opacity")).toBe(true);
  });

  it("click on a cluster zooms in and click on a POI opens its detail", async () => {
    const mod = await import("./clustering");
    const pois = loadFixture();
    const region = {
      latitude: 49.8,
      longitude: 15.5,
      latitudeDelta: 3.5,
      longitudeDelta: 6.0,
    };
    const items = mod.clusterPois(pois, region);
    const cluster = items.find((i) => i.kind === "cluster");
    expect(!!cluster, "need a cluster to test zoom").toBe(true);
    if (cluster && cluster.kind === "cluster") {
      const next = mod.nextRegionForCluster(cluster, region);
      expect(next.latitudeDelta < region.latitudeDelta).toBe(true);
      expect(next.longitudeDelta < region.longitudeDelta).toBe(true);
      expect(Math.abs(next.latitude - cluster.latitude) < 1e-9).toBe(true);
      expect(Math.abs(next.longitude - cluster.longitude) < 1e-9).toBe(true);
    }
    const view = read(mapViewPath);
    expect(view.includes("cluster")).toBe(true);
    expect(view.includes("getClusterExpansionZoom")).toBe(true);
    expect(view.includes("easeTo")).toBe(true);
    expect(view.includes("nextZoomForCluster")).toBe(true);
    expect(view.includes("onSelect")).toBe(true);
    expect(view.includes("toSuperclusterPoints")).toBe(true);
    const page = read(mapPagePath);
    expect(page.includes("BottomSheet")).toBe(true);
    expect(page.includes("onSelect") || page.includes("handleSelect")).toBe(true);
    expect(page.includes("selected")).toBe(true);
    const sheet = read(bottomSheetPath);
    expect(sheet.includes("bottom-sheet")).toBe(true);
  });

  it("keeps locate-me working", () => {
    const page = read(mapPagePath);
    expect(page.includes("locate-btn")).toBe(true);
    expect(page.includes("useGeolocation")).toBe(true);
    expect(page.includes("locate")).toBe(true);
    expect(page.includes("userPos") || page.includes("userPosition")).toBe(true);
    const view = read(mapViewPath);
    expect(view.includes("user-accuracy") || view.includes("user-dot")).toBe(true);
    expect(view.includes("flyTo")).toBe(true);
    const geo = read(geolocationPath);
    expect(geo.includes("getCurrentPosition")).toBe(true);
    expect(geo.includes("locate")).toBe(true);
  });

  it("MapView still clusters client-side via supercluster", () => {
    const view = read(mapViewPath);
    expect(view.includes("supercluster") || view.includes("Supercluster")).toBe(true);
    expect(view.includes("getClusters")).toBe(true);
    expect(view.includes("resolveMapStyle")).toBe(true);
  });
});

describe("visit history name resolution", () => {
  it("prefers poi_name from the visits payload", () => {
    const entries = buildVisitHistory([
      { id: 1, poi_id: 42, visited_at: "2026-12-01T10:00:00Z",
        poi_name: "Pramen X", poi_category_slug: "pramen" },
    ]);
    expect(entries[0].name).toBe("Pramen X");
  });
});

describe("timed render over full dataset stays interactive", () => {
  it("20 region updates (grid) each against a different bbox and zoom keep p95 under 400ms", async () => {
    const mod = await import("./clustering");
    const pois = loadFixture();
    expect(pois.length).toBe(1605);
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
    const deltas = new Set(regions.map((r) => `${r.latitudeDelta}x${r.longitudeDelta}`));
    expect(deltas.size >= 3, "must cover different zooms").toBe(true);

    const samples: number[] = [];
    for (const region of regions) {
      const start = performance.now();
      const filtered = mod.filterPoisByCategory(pois, null);
      const items = mod.clusterPois(filtered, region);
      expect(items.length > 0).toBe(true);
      const elapsed = performance.now() - start;
      samples.push(elapsed);
    }
    const ordered = [...samples].sort((a, b) => a - b);
    const idx = Math.max(0, Math.ceil(0.95 * ordered.length) - 1);
    const p95 = ordered[idx];
    expect(
      p95 < 400,
      `p95 render ${p95.toFixed(2)}ms exceeds 400ms: ${ordered.map((s) => s.toFixed(2)).join(",")}`,
    ).toBe(true);
  });

  it("20 bbox/zoom updates via supercluster render path keep p95 under 400ms", async () => {
    const mod = await import("./clustering");
    const pois = loadFixture();
    expect(pois.length).toBe(1605);
    const index = mod.createClusterIndex(pois);
    // Center each bbox on a real POI so every viewport contains at least
    // one marker even at tight zoom; deltas still cover wide to tight.
    const cases: Array<{ bbox: string; zoom: number }> = [];
    for (let i = 0; i < 20; i++) {
      const anchor = pois[(i * 80 + 7) % pois.length] as {
        geometry: { coordinates: [number, number] };
      };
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
      const elapsed = performance.now() - start;
      samples.push(elapsed);
    }
    const p95 = mod.p95Of(samples);
    const ordered = [...samples].sort((a, b) => a - b);
    expect(
      p95 < 400,
      `p95 supercluster ${p95.toFixed(2)}ms exceeds 400ms: ${ordered.map((s) => s.toFixed(2)).join(",")}`,
    ).toBe(true);
  });
});
