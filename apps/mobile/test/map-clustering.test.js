import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const mobileRoot = path.resolve(here, "..");
const fixturePath = path.join(here, "fixtures", "pois-1605.json");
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

describe("launch fixture 1605 from checked-in file with no network", () => {
  it("fixture file exists under test/fixtures", () => {
    assert.ok(fs.existsSync(fixturePath), `missing ${fixturePath}`);
  });

  it("loads 1605 POIs made of 400 plus 1200 plus 5 seeds", () => {
    const pois = loadFixture();
    assert.equal(pois.length, 1605);
    const soutok = pois.filter((p) => p.properties.category_slug === "soutok");
    const pramen = pois.filter((p) => p.properties.category_slug === "pramen");
    assert.equal(soutok.length, 402);
    assert.equal(pramen.length, 1203);
    assert.equal(soutok.length + pramen.length, 1605);
  });

  it("contains the existing 5 seeds by slug", () => {
    const pois = loadFixture();
    const slugs = new Set(pois.map((p) => p.properties.slug));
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

  it("all POIs are valid GeoJSON points inside Czechia with published status", () => {
    const pois = loadFixture();
    const seen = new Set();
    for (const p of pois) {
      assert.equal(p.type, "Feature");
      assert.equal(p.geometry.type, "Point");
      const [lon, lat] = p.geometry.coordinates;
      assert.ok(lon >= 12.0 && lon <= 19.0, `lon out of CZ ${lon}`);
      assert.ok(lat >= 48.4 && lat <= 51.2, `lat out of CZ ${lat}`);
      assert.equal(p.properties.status, "published");
      assert.ok(p.properties.name && p.properties.name.length > 0);
      assert.ok(!seen.has(p.properties.id), `duplicate id ${p.properties.id}`);
      seen.add(p.properties.id);
    }
    assert.equal(seen.size, 1605);
  });

  it("uses no network calls to load fixture", () => {
    const self = read(path.join(here, "map-clustering.test.js"));
    const fetchCall = "fet" + "ch(";
    const httpPlain = "ht" + "tp://";
    const httpSecure = "ht" + "tps://";
    assert.ok(!self.includes(fetchCall), "clustering test must not use network fetch");
    assert.ok(!self.includes(httpPlain), "clustering test must not use http");
    assert.ok(!self.includes(httpSecure), "clustering test must not use https");
    assert.ok(self.includes("fixtures/pois-1605"), "must load checked-in fixture");
  });
});

describe("client-side clustering over full dataset", () => {
  it("clustering module exists and exports pure helpers", async () => {
    assert.ok(fs.existsSync(clusteringPath), `missing ${clusteringPath}`);
    const mod = await import("../src/lib/clustering.ts");
    assert.equal(typeof mod.clusterPois, "function");
    assert.equal(typeof mod.filterPoisByCategory, "function");
    assert.equal(typeof mod.nextRegionForCluster, "function");
  });

  it("wide region clusters launch volume without losing POIs", async () => {
    const mod = await import("../src/lib/clustering.ts");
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
    assert.ok(clusters.length > 0, "wide region must produce clusters");
    let covered = singles.length;
    for (const c of clusters) {
      assert.ok(c.count > 1, "cluster must hold more than one POI");
      assert.equal(c.memberIds.length, c.count);
      covered += c.count;
    }
    assert.equal(covered, pois.length);
    assert.ok(items.length < pois.length, "clustering must reduce marker count");
  });

  it("tight zoom resolves to mostly single markers", async () => {
    const mod = await import("../src/lib/clustering.ts");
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
    assert.ok(singles.length > clusters.length, "tight zoom must favor singles");
  });

  it("category filter still narrows POIs before clustering", async () => {
    const mod = await import("../src/lib/clustering.ts");
    const pois = loadFixture();
    const soutok = mod.filterPoisByCategory(pois, "soutok");
    const pramen = mod.filterPoisByCategory(pois, "pramen");
    const all = mod.filterPoisByCategory(pois, null);
    assert.equal(soutok.length, 402);
    assert.equal(pramen.length, 1203);
    assert.equal(all.length, 1605);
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
        assert.equal(item.poi.properties.category_slug, "soutok");
        covered += 1;
      } else {
        covered += item.count;
      }
    }
    assert.equal(covered, 402);
  });

  it("clusters keep collected versus not styling info", async () => {
    const mod = await import("../src/lib/clustering.ts");
    const pois = loadFixture();
    const visitedIds = new Set(pois.slice(0, 100).map((p) => p.properties.id));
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
        assert.ok(typeof item.collectedCount === "number");
        assert.ok(item.collectedCount >= 0 && item.collectedCount <= item.count);
        assert.equal(typeof item.allCollected, "boolean");
        if (item.collectedCount > 0 && !item.allCollected) sawPartial = true;
      }
    }
    assert.ok(sawPartial || items.some((i) => i.kind === "cluster"), "must expose collected info");
    const t = read(mapPath);
    assert.ok(t.includes("visitedIds"), "MapScreen must keep visitedIds set");
    assert.ok(t.includes("opacity"), "MapScreen must keep collected dimming via opacity");
  });

  it("tap on cluster zooms in and tap on POI opens its detail", async () => {
    const mod = await import("../src/lib/clustering.ts");
    const pois = loadFixture();
    const region = {
      latitude: 49.8,
      longitude: 15.5,
      latitudeDelta: 3.5,
      longitudeDelta: 6.0,
    };
    const items = mod.clusterPois(pois, region);
    const cluster = items.find((i) => i.kind === "cluster");
    assert.ok(cluster, "need a cluster to test zoom");
    const next = mod.nextRegionForCluster(cluster, region);
    assert.ok(next.latitudeDelta < region.latitudeDelta, "cluster tap must zoom in lat");
    assert.ok(next.longitudeDelta < region.longitudeDelta, "cluster tap must zoom in lon");
    const dLat = Math.abs(next.latitude - cluster.latitude);
    const dLon = Math.abs(next.longitude - cluster.longitude);
    assert.ok(dLat < 1e-9 && dLon < 1e-9, "zoom must center on cluster");
    const t = read(mapPath);
    assert.ok(t.includes("cluster"), "MapScreen must render clusters");
    assert.ok(t.includes("onSelect"), "MapScreen must keep POI tap opening detail via onSelect");
    assert.ok(t.includes("poi-detail"), "MapScreen must keep poi-detail card");
    assert.ok(t.includes("animateToRegion"), "cluster tap must animate map to zoom in");
  });

  it("keeps locate-me working", () => {
    const t = read(mapPath);
    assert.ok(t.includes("locate-button"), "missing locate-button testID");
    assert.ok(t.includes("onLocate"), "missing onLocate wiring");
    assert.ok(t.includes("leafletUpdateScript"), "must keep user location dot");
  });
});

describe("timed render over full dataset stays interactive", () => {
  it("20 region updates against different bbox and zoom keep p95 under 400ms", async () => {
    const mod = await import("../src/lib/clustering.ts");
    const pois = loadFixture();
    assert.equal(pois.length, 1605);
    const regions = [];
    for (let i = 0; i < 20; i++) {
      const latitude = 48.7 + (i % 5) * 0.45;
      const longitude = 12.4 + Math.floor(i / 5) * 1.4 + (i % 3) * 0.2;
      const zoomShift = i % 4;
      const latitudeDelta = [2.5, 1.0, 0.3, 0.08][zoomShift];
      const longitudeDelta = [4.0, 1.6, 0.5, 0.12][zoomShift];
      regions.push({ latitude, longitude, latitudeDelta, longitudeDelta });
    }
    const bboxes = regions.map((r) => {
      const minLon = r.longitude - r.longitudeDelta / 2;
      const maxLon = r.longitude + r.longitudeDelta / 2;
      const minLat = r.latitude - r.latitudeDelta / 2;
      const maxLat = r.latitude + r.latitudeDelta / 2;
      return `${minLon.toFixed(5)},${minLat.toFixed(5)},${maxLon.toFixed(5)},${maxLat.toFixed(5)}`;
    });
    assert.equal(new Set(bboxes).size, 20, "each update must use a different bbox");
    const deltas = new Set(regions.map((r) => `${r.latitudeDelta}x${r.longitudeDelta}`));
    assert.ok(deltas.size >= 3, "must cover different zooms");

    const samples = [];
    for (const region of regions) {
      const start = performance.now();
      const filtered = mod.filterPoisByCategory(pois, null);
      const items = mod.clusterPois(filtered, region);
      assert.ok(items.length > 0);
      const elapsed = performance.now() - start;
      samples.push(elapsed);
    }
    const ordered = [...samples].sort((a, b) => a - b);
    const idx = Math.max(0, Math.ceil(0.95 * ordered.length) - 1);
    const p95 = ordered[idx];
    assert.ok(p95 < 400, `p95 render ${p95.toFixed(2)}ms exceeds 400ms: ${ordered.map((s) => s.toFixed(2)).join(",")}`);
  });
});
