import { describe, it, expect, afterEach, vi } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import {
  clusterPois,
  filterPois,
  filterPoisByCategory,
  filterPoisByCollected,
  filterPoisBySearch,
  sortPoisForList,
} from "../lib/clustering";
import { haversineMeters } from "../lib/api";

const here = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(here, "../..");
const fixturePath = path.join(webRoot, "test", "fixtures", "pois-1605.json");
const clusteringPath = path.join(webRoot, "src", "lib", "clustering.ts");
const mapPagePath = path.join(webRoot, "src", "routes", "MapPage.tsx");
const mapViewPath = path.join(webRoot, "src", "components", "MapView.tsx");
const bottomSheetPath = path.join(webRoot, "src", "components", "BottomSheet.tsx");
const filterSheetPath = path.join(webRoot, "src", "components", "FilterControls.tsx");
const listPanelPath = path.join(webRoot, "src", "components", "ListPanel.tsx");
const geolocationPath = path.join(webRoot, "src", "hooks", "useGeolocation.ts");
const profilePath = path.join(webRoot, "src", "routes", "ProfilePage.tsx");
const sharedEnPath = path.join(webRoot, "..", "..", "packages", "shared", "src", "i18n", "en.ts");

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

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function mockPois(): any[] {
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
      properties: { id: 3, name: "Studanka U buku 0001", category_slug: "pramen" },
    },
    {
      type: "Feature",
      geometry: { type: "Point", coordinates: [14.0, 50.0] },
      properties: { id: 4, name: "PRAMEN VLTAVY", category_slug: "pramen" },
    },
  ];
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function mockDiaPois(): any[] {
  return [
    {
      type: "Feature",
      geometry: { type: "Point", coordinates: [14.0, 50.0] },
      properties: { id: 11, name: "Studanka U buku", category_slug: "pramen" },
    },
    {
      type: "Feature",
      geometry: { type: "Point", coordinates: [14.1, 50.1] },
      properties: { id: 12, name: "Soutok Vltavy a Berounky", category_slug: "soutok" },
    },
  ];
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("in-memory search filterPoisBySearch from mocked data", () => {
  it("helper exists as pure export", () => {
    expect(fs.existsSync(clusteringPath)).toBe(true);
    expect(typeof filterPoisBySearch).toBe("function");
    expect(typeof sortPoisForList).toBe("function");
  });

  it("empty returns all", () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const pois = mockPois() as any;
    expect(filterPoisBySearch(pois, "").length).toBe(4);
    expect(filterPoisBySearch(pois, "   ").length).toBe(4);
    expect(filterPoisBySearch(pois, null).length).toBe(4);
    expect(filterPoisBySearch(pois, undefined).length).toBe(4);
  });

  it("mocked diacritics-insensitive case-insensitive substring on name", () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const pois = mockDiaPois() as any;
    expect(filterPoisBySearch(pois, "studanka").length).toBe(1);
    expect(filterPoisBySearch(pois, "STUDANKA").length).toBe(1);
    expect(filterPoisBySearch(pois, "vltav").length).toBe(1);
    expect(filterPoisBySearch(pois, "VLTAV").length).toBe(1);
    expect(filterPoisBySearch(pois, "  vltav  ").length).toBe(1);
    expect(filterPoisBySearch(pois, "xyznotfound").length).toBe(0);
  });

  it("never mutates input", () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const pois = mockPois() as any;
    const before = JSON.stringify(pois);
    const out = filterPoisBySearch(pois, "vltav");
    expect(out.length).toBe(2);
    expect(JSON.stringify(pois)).toBe(before);
    const outAll = filterPoisBySearch(pois, "");
    expect(JSON.stringify(pois)).toBe(before);
    expect(outAll.length).toBe(4);
  });

  it("fixture search counts stay diacritics-insensitive", () => {
    const pois = loadFixture();
    expect(pois.length).toBe(1605);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(filterPoisBySearch(pois as any, "").length).toBe(1605);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(filterPoisBySearch(pois as any, "   ").length).toBe(1605);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(filterPoisBySearch(pois as any, "vltav").length).toBe(31);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(filterPoisBySearch(pois as any, "VLTAV").length).toBe(31);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(filterPoisBySearch(pois as any, "  vltav  ").length).toBe(31);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(filterPoisBySearch(pois as any, "labe").length).toBe(70);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(filterPoisBySearch(pois as any, "studanka").length).toBe(600);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(filterPoisBySearch(pois as any, "xyznotfound").length).toBe(0);
  });
});

describe("mocked list sortPoisForList nearest-first versus name-ordered", () => {
  it("returns new array and never mutates input", () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const pois = mockPois() as any;
    const before = JSON.stringify(pois);
    const sorted: any[] = sortPoisForList(pois, null);
    expect(sorted.length).toBe(4);
    expect(sorted).not.toBe(pois);
    expect(JSON.stringify(pois)).toBe(before);
    const sortedPos: any[] = sortPoisForList(pois, { lat: 49.9942, lon: 14.3571 });
    expect(sortedPos).not.toBe(pois);
    expect(JSON.stringify(pois)).toBe(before);
  });

  it("mocked list with position is nearest-first with name then id tiebreak", () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const pois = mockPois() as any;
    const position = { lat: 49.9942, lon: 14.3571 };
    const sorted: any[] = sortPoisForList(pois, position);
    expect(sorted.length).toBe(4);
    expect(sorted[0].properties.id).toBe(1);
    let prev = -1;
    for (const poi of sorted) {
      const [lon, lat] = (poi as { geometry: { coordinates: [number, number] } }).geometry
        .coordinates;
      const d = haversineMeters(position, { lat, lon });
      expect(d >= prev - 1e-9).toBe(true);
      prev = d;
    }
    // Tiebreak: same coords order by name then id.
    const tied = [
      {
        type: "Feature",
        geometry: { type: "Point", coordinates: [14.0, 50.0] },
        properties: { id: 20, name: "B place", category_slug: "pramen" },
      },
      {
        type: "Feature",
        geometry: { type: "Point", coordinates: [14.0, 50.0] },
        properties: { id: 19, name: "A place", category_slug: "pramen" },
      },
    ];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const tiedSorted: any[] = sortPoisForList(tied as any, { lat: 50.0, lon: 14.0 });
    expect(tiedSorted[0].properties.id).toBe(19);
    expect(tiedSorted[1].properties.id).toBe(20);
  });

  it("mocked list without position is name then id ordered", () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const pois = mockPois() as any;
    const before = pois.map((p: { properties: { id: number } }) => p.properties.id);
    const sorted: any[] = sortPoisForList(pois, null);
    expect(sorted.length).toBe(4);
    expect(pois.map((p: { properties: { id: number } }) => p.properties.id)).toEqual(before);
    for (let i = 1; i < sorted.length; i++) {
      const prevName = String(sorted[i - 1].properties.name);
      const curName = String(sorted[i].properties.name);
      const c = prevName.localeCompare(curName, "cs");
      expect(c <= 0).toBe(true);
      if (c === 0) {
        expect(sorted[i - 1].properties.id < sorted[i].properties.id).toBe(true);
      }
    }
    const sortedUndef: any[] = sortPoisForList(pois, undefined);
    expect(sortedUndef.length).toBe(4);
    expect(sortedUndef[0].properties.id).toBe(sorted[0].properties.id);
  });

  it("fixture list with position is nearest-first and without is name-ordered", () => {
    const pois = loadFixture();
    const position = { lat: 49.9942, lon: 14.3571 };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const sorted: any[] = sortPoisForList(pois as any, position);
    expect(sorted.length).toBe(1605);
    expect(sorted[0].properties.id).toBe(1);
    let prev = -1;
    for (const poi of sorted) {
      const [lon, lat] = (poi as { geometry: { coordinates: [number, number] } }).geometry
        .coordinates;
      const d = haversineMeters(position, { lat, lon });
      expect(d >= prev - 1e-9).toBe(true);
      prev = d;
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const byName: any[] = sortPoisForList(pois as any, null);
    expect(byName.length).toBe(1605);
    for (let i = 1; i < byName.length; i++) {
      const a = String(byName[i - 1].properties.name);
      const b = String(byName[i].properties.name);
      const c = a.localeCompare(b, "cs");
      expect(c <= 0).toBe(true);
      if (c === 0) {
        expect(byName[i - 1].properties.id < byName[i].properties.id).toBe(true);
      }
    }
  });

  it("empty filter result stays empty through sort", () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const pois = mockPois() as any;
    const empty = filterPoisBySearch(pois, "xyznotfound");
    expect(empty.length).toBe(0);
    expect(sortPoisForList(empty, { lat: 49.8, lon: 15.5 }).length).toBe(0);
    expect(sortPoisForList(empty, null).length).toBe(0);
  });
});

describe("mocked category plus collected plus search combine in order", () => {
  it("manual chain category then collected then search matches combined helper", () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const pois = mockPois() as any;
    const visitedIds = new Set<number>([1, 2]);
    const cases: Array<[string | null, "all" | "collected" | "not_collected", string]> = [
      [null, "all", ""],
      ["soutok", "collected", "vltav"],
      ["pramen", "not_collected", "labe"],
      [null, "collected", ""],
      ["soutok", "all", "vltav"],
    ];
    for (const [category, collected, search] of cases) {
      const byCat = filterPoisByCategory(pois, category);
      const byColl = filterPoisByCollected(byCat, collected, visitedIds);
      const bySearch = filterPoisBySearch(byColl, search);
      const combined = filterPois(pois, { category, collected, search, visitedIds });
      expect(combined.map((p) => p.properties.id)).toEqual(
        bySearch.map((p) => p.properties.id),
      );
    }
  });

  it("fixture combine counts in order", () => {
    const pois = loadFixture();
    const visitedIds = new Set<number>(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (pois as any).slice(0, 100).map((p: any) => p.properties.id as number),
    );
    const combo = (
      category: string | null,
      collected: "all" | "collected" | "not_collected",
      search: string,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ) => filterPois(pois as any, { category, collected, search, visitedIds }).length;
    expect(combo("soutok", "all", "")).toBe(402);
    expect(combo("pramen", "all", "")).toBe(1203);
    expect(combo(null, "all", "vltav")).toBe(31);
    expect(combo("soutok", "all", "vltav")).toBe(30);
    expect(combo("pramen", "all", "vltav")).toBe(1);
    expect(combo("soutok", "collected", "")).toBe(97);
    expect(combo("pramen", "collected", "")).toBe(3);
    expect(combo("soutok", "not_collected", "")).toBe(305);
    expect(combo("pramen", "not_collected", "")).toBe(1200);
    expect(combo(null, "collected", "vltav")).toBe(10);
    expect(combo(null, "not_collected", "vltav")).toBe(21);
    expect(combo("soutok", "collected", "vltav")).toBe(9);
    expect(combo("pramen", "not_collected", "labe")).toBe(40);
    expect(combo(null, "all", "xyznotfound")).toBe(0);
    expect(combo("pramen", "all", "studanka")).toBe(600);
    expect(combo("soutok", "all", "studanka")).toBe(0);
  });
});

describe("mocked typing keeps loader call count stable while visible set narrows", () => {
  it("keystrokes filter in memory without refetch", () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const loaded = mockPois() as any;
    let loaderCalls = 0;
    const mockLoader = () => {
      loaderCalls += 1;
      return loaded;
    };
    const all = mockLoader();
    expect(loaderCalls).toBe(1);
    expect(all.length).toBe(4);
    const steps = ["v", "vl", "vlt", "vltav"];
    let prevLen = all.length + 1;
    for (const q of steps) {
      const visible = filterPoisBySearch(all, q);
      expect(loaderCalls).toBe(1);
      expect(visible.length <= prevLen).toBe(true);
      prevLen = visible.length;
    }
    const finalVisible = filterPoisBySearch(all, "vltav");
    expect(loaderCalls).toBe(1);
    expect(finalVisible.length).toBe(2);
    expect(finalVisible.length < all.length).toBe(true);
  });

  it("fixture typing narrows without extra load", () => {
    const pois = loadFixture();
    let loaderCalls = 0;
    const mockLoader = () => {
      loaderCalls += 1;
      return pois;
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const all = mockLoader() as any[];
    expect(loaderCalls).toBe(1);
    const steps = ["v", "vl", "vlt", "vltav"];
    let prevLen = all.length + 1;
    for (const q of steps) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const visible = filterPoisBySearch(all as any, q);
      expect(loaderCalls).toBe(1);
      expect(visible.length <= prevLen).toBe(true);
      prevLen = visible.length;
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(filterPoisBySearch(all as any, "vltav").length).toBe(31);
    expect(loaderCalls).toBe(1);
  });

  it("map page excludes search text from network loader params", () => {
    const page = read(mapPagePath);
    expect(page.includes("usePois")).toBe(true);
    expect(page.includes("filterPoisBySearch")).toBe(true);
    expect(page.includes("sortPoisForList")).toBe(true);
    expect(page.includes("filteredPois")).toBe(true);
    expect(page.includes("sortedPois")).toBe(true);
    expect(page.includes("no extra network request per keystroke")).toBe(true);
    expect(page.includes("handleSearchChange")).toBe(true);
    // Loader block must not carry search text - keystrokes never refetch.
    const useIdx = page.indexOf("usePois({");
    expect(useIdx >= 0).toBe(true);
    const loaderSlice = page.slice(useIdx, useIdx + 400);
    expect(loaderSlice.includes("bbox")).toBe(true);
    expect(loaderSlice.includes("category")).toBe(true);
    expect(loaderSlice.includes("search")).toBe(false);
    // Shared filtered set in order: category then collected then search.
    const catIdx = page.indexOf("filterPoisByCategory");
    const collIdx = page.indexOf("filterPoisByCollected");
    const searchIdx = page.indexOf("filterPoisBySearch");
    expect(catIdx >= 0 && collIdx >= 0 && searchIdx >= 0).toBe(true);
    expect(catIdx < collIdx && collIdx < searchIdx).toBe(true);
    expect(page.includes("pois={filteredPois}")).toBe(true);
  });
});

describe("map plus list toggle sharing same filter state", () => {
  it("uses a floating list control instead of the old toggle", () => {
    const page = read(mapPagePath);
    expect(page.includes("open-list")).toBe(true);
    expect(page.includes("open-filters")).toBe(true);
    expect(page.includes("FloatingControl")).toBe(true);
    expect(page.includes("ListPanel")).toBe(true);
    expect(page.includes("sheets.list")).toBe(true);
    expect(page.includes("filteredPois")).toBe(true);
    expect(page.includes("sortedPois")).toBe(true);
  });

  it("list shows visible count plus empty state plus rows", () => {
    const page = read(mapPagePath);
    const panel = read(listPanelPath);
    const en = read(sharedEnPath);
    expect(panel.includes("list-count")).toBe(true);
    expect(panel.includes("map.places") || panel.includes("places")).toBe(true);
    expect(en.includes("places")).toBe(true);
    expect(panel.includes("list-empty")).toBe(true);
    expect(panel.includes("map.listEmpty")).toBe(true);
    expect(en.includes("No places match")).toBe(true);
    expect(panel.includes("poi-list")).toBe(true);
    expect(panel.includes("list-row-")).toBe(true);
    expect(panel.includes("haversineMeters")).toBe(true);
    expect(panel.includes("map.mAway")).toBe(true);
    expect(en.includes("m away")).toBe(true);
    expect(panel.includes("toFixed")).toBe(true);
    expect(page.includes("handleSelect")).toBe(true);
    expect(page.includes("BottomSheet")).toBe(true);
    expect(page.includes("selected")).toBe(true);
  });

  it("rows show name plus category plus collected state plus distance plus coords", () => {
    const panel = read(listPanelPath);
    const en = read(sharedEnPath);
    expect(panel.includes("poi.properties.name") || panel.includes("properties.name")).toBe(true);
    expect(panel.includes("category_slug")).toBe(true);
    expect(panel.includes("collected")).toBe(true);
    expect(panel.includes("filter.notCollected")).toBe(true);
    expect(en.includes("Not collected")).toBe(true);
    expect(panel.includes("haversineMeters")).toBe(true);
    expect(panel.includes("map.mAway")).toBe(true);
    expect(panel.includes("toFixed")).toBe(true);
  });
});

describe("existing map clustering plus filters plus detail plus locate still covered", () => {
  it("keeps client-side clustering over full dataset", () => {
    const mod = { clusterPois };
    const pois = loadFixture();
    const region = {
      latitude: 49.8,
      longitude: 15.5,
      latitudeDelta: 3.5,
      longitudeDelta: 6.0,
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const items = mod.clusterPois(pois as any, region);
    expect(items.length > 0).toBe(true);
    expect(items.length < pois.length).toBe(true);
    const view = read(mapViewPath);
    expect(view.includes("supercluster") || view.includes("Supercluster")).toBe(true);
    expect(view.includes("getClusters")).toBe(true);
    expect(view.includes("getClusterExpansionZoom")).toBe(true);
    expect(view.includes("easeTo")).toBe(true);
    expect(view.includes("nextZoomForCluster")).toBe(true);
    expect(view.includes("onSelect")).toBe(true);
    expect(view.includes("toSuperclusterPoints")).toBe(true);
  });

  it("keeps filters plus detail plus locate", () => {
    const page = read(mapPagePath);
    expect(page.includes("filterPoisByCategory")).toBe(true);
    expect(page.includes("filterPoisByCollected")).toBe(true);
    expect(page.includes("FilterSheet")).toBe(true);
    expect(page.includes("BottomSheet")).toBe(true);
    expect(page.includes("onSelect") || page.includes("handleSelect")).toBe(true);
    expect(page.includes("selected")).toBe(true);
    expect(page.includes("locate-btn")).toBe(true);
    expect(page.includes("useGeolocation")).toBe(true);
    expect(page.includes("locate")).toBe(true);
    expect(page.includes("userPos") || page.includes("userPosition")).toBe(true);
    const view = read(mapViewPath);
    expect(view.includes("visitedIds")).toBe(true);
    expect(view.includes("poi-marker--collected")).toBe(true);
    expect(view.includes("poi-marker--not-collected")).toBe(true);
    expect(view.includes("user-accuracy") || view.includes("user-dot")).toBe(true);
    expect(view.includes("flyTo")).toBe(true);
    const sheet = read(bottomSheetPath);
    expect(sheet.includes('from "./Sheet"')).toBe(true);
    expect(sheet.includes("<Sheet")).toBe(true);
    expect(sheet.includes("poi-sheet")).toBe(true);
    const filterSheet = read(filterSheetPath);
    expect(filterSheet.includes("categories")).toBe(true);
    expect(filterSheet.includes("chip-${")).toBe(true);
    expect(filterSheet.includes("filter-search")).toBe(true);
    const geo = read(geolocationPath);
    expect(geo.includes("getCurrentPosition")).toBe(true);
    expect(geo.includes("locate")).toBe(true);
  });

  it("keeps profile stats plus history", () => {
    const t = read(profilePath);
    expect(t.includes("stats-card")).toBe(true);
    expect(t.includes("stats-total")).toBe(true);
    expect(t.includes("stats-completion")).toBe(true);
    expect(t.includes("by_category")).toBe(true);
    expect(t.includes("history-section")).toBe(true);
    expect(t.includes("history-count")).toBe(true);
    expect(t.includes("history-empty")).toBe(true);
    expect(t.includes("history-login-hint")).toBe(true);
    expect(t.includes("buildVisitHistory")).toBe(true);
  });

  it("uses mock data with no network calls in tests", () => {
    const self = read(path.join(here, "MapList.test.ts"));
    const fetchCall = "fet" + "ch(";
    const httpPlain = "ht" + "tp://";
    const httpSecure = "ht" + "tps://";
    expect(self.includes(fetchCall)).toBe(false);
    expect(self.includes(httpPlain)).toBe(false);
    expect(self.includes(httpSecure)).toBe(false);
    expect(self.includes("mockPois")).toBe(true);
    expect(self.includes("fixtures/pois-1605")).toBe(true);
  });
});
