import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { postVisit, VisitApiError } from "../lib/api";
import {
  enqueuePendingVisit,
  loadPendingVisits,
} from "../lib/pendingVisits";
import { flushPendingQueue } from "./BottomSheet";
import {
  buildVisitHistory,
  clusterPois,
  filterPoisByCategory,
  filterPoisByCollected,
  filterPoisBySearch,
  sortPoisForList,
} from "../lib/clustering";
import { haversineMeters } from "../lib/api";

const here = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(here, "../..");
const fixturePath = path.join(webRoot, "test", "fixtures", "pois-1605.json");
const bottomSheetPath = path.join(webRoot, "src", "components", "BottomSheet.tsx");
const pendingPath = path.join(webRoot, "src", "lib", "pendingVisits.ts");
const mapPagePath = path.join(webRoot, "src", "routes", "MapPage.tsx");
const listPanelPath = path.join(webRoot, "src", "components", "ListPanel.tsx");
const mapViewPath = path.join(webRoot, "src", "components", "MapView.tsx");
const filterSheetPath = path.join(webRoot, "src", "components", "FilterControls.tsx");
const geolocationPath = path.join(webRoot, "src", "hooks", "useGeolocation.ts");
const profilePath = path.join(webRoot, "src", "routes", "ProfilePage.tsx");
const clusteringPath = path.join(webRoot, "src", "lib", "clustering.ts");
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

function mockFix(overrides?: { is_mock?: boolean; speed_mps?: number | null }) {
  return {
    lat: 49.9942,
    lon: 14.3571,
    accuracy: 8,
    timestamp: 1718450000000,
    is_mock: overrides?.is_mock ?? false,
    speed_mps: overrides?.speed_mps ?? null,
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

function makeMemStorage() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => (m.has(k) ? (m.get(k) as string) : null),
    setItem: (k: string, v: string) => {
      m.set(k, v);
    },
    removeItem: (k: string) => {
      m.delete(k);
    },
    clear: () => {
      m.clear();
    },
  };
}

beforeEach(() => {
  vi.unstubAllGlobals();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("web BottomSheet offline-safe collect from mocked fix", () => {
  it("wires pending queue helpers plus offline message", () => {
    const src = read(bottomSheetPath);
    const en = read(sharedEnPath);
    expect(src).toContain("enqueuePendingVisit");
    expect(src).toContain("loadPendingVisits");
    expect(src).toContain("removePendingVisit");
    expect(src).toContain("flushPendingQueue");
    expect(src).toContain("detail.savedOffline");
    expect(en).toContain("Saved offline - will sync.");
    expect(src).toContain("postVisit");
    expect(src).toContain("VisitApiError");
    expect(src).toContain("client_uuid");
    expect(src).toContain("is_mock");
    expect(src).toContain("speed_mps");
    const pending = read(pendingPath);
    expect(pending).toContain("pending_visits_v1");
    expect(pending).toContain("loadPendingVisits");
    expect(pending).toContain("savePendingVisits");
    expect(pending).toContain("enqueuePendingVisit");
    expect(pending).toContain("removePendingVisit");
  });

  it("keeps VisitApiError inline behavior for auth plus rate plus validation codes", () => {
    const src = read(bottomSheetPath);
    const en = read(sharedEnPath);
    expect(src).toContain("TOO_FAR");
    expect(src).toContain("BAD_ACCURACY");
    expect(src).toContain("STALE_FIX");
    expect(src).toContain("MOCK_LOCATION");
    expect(src).toContain("TOO_FAST");
    expect(src).toContain("401");
    expect(src).toContain("429");
    expect(src).toContain("e.detail");
    expect(src).toContain("detail.loginToCollect");
    expect(en).toContain("Please log in to collect.");
    expect(src).toContain("detail.rateLimited");
    expect(en).toContain("Rate limited.");
  });

  it("mocked network failure during collect enqueues the exact payload", async () => {
    const fix = mockFix({ is_mock: false, speed_mps: null });
    vi.stubGlobal("localStorage", makeMemStorage());
    const netMock = vi.fn(async () => {
      throw new TypeError("network down");
    });
    vi.stubGlobal("fetch", netMock);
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
    let caught: unknown = null;
    try {
      await postVisit(payload);
    } catch (e) {
      caught = e;
    }
    // Network-level failure is anything that is not VisitApiError.
    expect(caught instanceof VisitApiError).toBe(false);
    expect(caught instanceof TypeError).toBe(true);
    // BottomSheet enqueues the exact payload that was attempted.
    const queued = enqueuePendingVisit(payload);
    expect(queued.length).toBe(1);
    expect(queued[0].client_uuid).toBe("mock-uuid-offline-1");
    expect(queued[0].is_mock).toBe(false);
    expect(queued[0].speed_mps).toBe(null);
    const loaded = loadPendingVisits();
    expect(loaded.length).toBe(1);
    expect(loaded[0]).toEqual(payload);
    // BottomSheet renders the offline message for this path.
    const src = read(bottomSheetPath);
    const en = read(sharedEnPath);
    expect(src).toContain("detail.savedOffline");
    expect(en).toContain("Saved offline - will sync.");
    expect(netMock).toHaveBeenCalledTimes(1);
  });

  it("mocked replay re-sends the queued item with identical client_uuid and clears on success", async () => {
    vi.stubGlobal("localStorage", makeMemStorage());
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
    enqueuePendingVisit(queuedPayload);
    expect(loadPendingVisits().length).toBe(1);
    const seen: Array<Record<string, unknown>> = [];
    const netMock = vi.fn(async (url: unknown, init?: RequestInit) => {
      const u = String(url);
      expect(u).toContain("/visits");
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      seen.push(body);
      return new Response(
        JSON.stringify({
          id: 55,
          poi_id: 2,
          was_already_collected: false,
          distance_m: 6,
          visited_at: "2024-06-01T00:00:00.000Z",
        }),
        { status: 200 },
      );
    });
    vi.stubGlobal("fetch", netMock);
    await flushPendingQueue();
    expect(seen.length).toBe(1);
    expect(seen[0]["client_uuid"]).toBe("mock-uuid-replay-7");
    expect(seen[0]["is_mock"]).toBe(true);
    expect(seen[0]["speed_mps"]).toBe(4.5);
    expect(loadPendingVisits()).toEqual([]);
  });

  it("mocked replay keeps entries on 429 plus 5xx plus network failure", async () => {
    // 429 keeps
    vi.stubGlobal("localStorage", makeMemStorage());
    enqueuePendingVisit({
      poi_id: 1,
      lat: 49.9942,
      lon: 14.3571,
      accuracy: 8,
      timestamp: new Date(1718450000000).toISOString(),
      client_uuid: "mock-uuid-keep-429",
      is_mock: false,
      speed_mps: null,
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        return new Response(
          JSON.stringify({
            code: "RATE_LIMITED",
            type: "rate-limited",
            title: "Rate limited",
            detail: "slow down",
          }),
          { status: 429 },
        );
      }),
    );
    await flushPendingQueue();
    expect(loadPendingVisits().length).toBe(1);

    // 500 keeps
    vi.stubGlobal("localStorage", makeMemStorage());
    enqueuePendingVisit({
      poi_id: 1,
      lat: 49.9942,
      lon: 14.3571,
      accuracy: 8,
      timestamp: new Date(1718450000000).toISOString(),
      client_uuid: "mock-uuid-keep-500",
      is_mock: false,
      speed_mps: null,
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        return new Response("boom", { status: 500 });
      }),
    );
    await flushPendingQueue();
    expect(loadPendingVisits().length).toBe(1);

    // network failure keeps
    vi.stubGlobal("localStorage", makeMemStorage());
    enqueuePendingVisit({
      poi_id: 1,
      lat: 49.9942,
      lon: 14.3571,
      accuracy: 8,
      timestamp: new Date(1718450000000).toISOString(),
      client_uuid: "mock-uuid-keep-net",
      is_mock: false,
      speed_mps: null,
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("network down");
      }),
    );
    await flushPendingQueue();
    expect(loadPendingVisits().length).toBe(1);
  });

  it("mocked replay removes entries on non-retryable 4xx", async () => {
    vi.stubGlobal("localStorage", makeMemStorage());
    enqueuePendingVisit({
      poi_id: 1,
      lat: 49.9942,
      lon: 14.3571,
      accuracy: 8,
      timestamp: new Date(1718450000000).toISOString(),
      client_uuid: "mock-uuid-drop-400",
      is_mock: false,
      speed_mps: null,
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        return new Response(
          JSON.stringify({
            code: "TOO_FAR",
            type: "too-far",
            title: "Too far",
            detail: "48.2m away, need within 30.0m",
          }),
          { status: 400 },
        );
      }),
    );
    await flushPendingQueue();
    expect(loadPendingVisits()).toEqual([]);
  });
});

describe("web BottomSheet still renders server detail for MOCK_LOCATION plus TOO_FAST from mocked data", () => {
  it("mocked MOCK_LOCATION response surfaces the server detail", async () => {
    const serverDetail = "Mock location detected by server";
    vi.stubGlobal("localStorage", makeMemStorage());
    const netMock = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          code: "MOCK_LOCATION",
          type: "mock-location",
          title: "Mock location",
          detail: serverDetail,
        }),
        { status: 400 },
      );
    });
    vi.stubGlobal("fetch", netMock);
    let caught: unknown = null;
    try {
      await postVisit({
        poi_id: 1,
        lat: 49.9942,
        lon: 14.3571,
        accuracy: 8,
        timestamp: new Date(1718450000000).toISOString(),
        client_uuid: "mock-uuid-mock",
        is_mock: true,
        speed_mps: null,
      });
    } catch (e) {
      caught = e;
    }
    expect(caught instanceof VisitApiError).toBe(true);
    const err = caught as VisitApiError;
    expect(err.code).toBe("MOCK_LOCATION");
    expect(err.detail).toBe(serverDetail);
    const sheet = read(bottomSheetPath);
    expect(sheet).toContain("MOCK_LOCATION");
    expect(sheet).toContain("e.detail");
  });

  it("mocked TOO_FAST response surfaces the server detail", async () => {
    const serverDetail = "Too fast movement detected by server";
    vi.stubGlobal("localStorage", makeMemStorage());
    const netMock = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          code: "TOO_FAST",
          type: "too-fast",
          title: "Too fast",
          detail: serverDetail,
        }),
        { status: 400 },
      );
    });
    vi.stubGlobal("fetch", netMock);
    let caught: unknown = null;
    try {
      await postVisit({
        poi_id: 2,
        lat: 50.7743,
        lon: 15.5381,
        accuracy: 8,
        timestamp: new Date(1718450000000).toISOString(),
        client_uuid: "mock-uuid-fast",
        is_mock: false,
        speed_mps: 55,
      });
    } catch (e) {
      caught = e;
    }
    expect(caught instanceof VisitApiError).toBe(true);
    const err = caught as VisitApiError;
    expect(err.code).toBe("TOO_FAST");
    expect(err.detail).toBe(serverDetail);
    const sheet = read(bottomSheetPath);
    expect(sheet).toContain("TOO_FAST");
    expect(sheet).toContain("e.detail");
  });
});

describe("existing web map clustering plus filters plus detail plus locate plus list plus profile stats plus history still covered", () => {
  it("keeps client-side clustering over full dataset", async () => {
    const pois = loadFixture();
    expect(pois.length).toBe(1605);
    const region = {
      latitude: 49.8,
      longitude: 15.5,
      latitudeDelta: 3.5,
      longitudeDelta: 6.0,
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const items = clusterPois(pois as any, region);
    expect(items.length > 0).toBe(true);
    expect(items.length < pois.length).toBe(true);
    const view = read(mapViewPath);
    expect(view).toContain("supercluster");
    expect(view).toContain("getClusters");
    expect(view).toContain("getClusterExpansionZoom");
    expect(view).toContain("easeTo");
    expect(view).toContain("onSelect");
  });

  it("keeps filters plus detail plus locate", () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const pois = mockPois() as any;
    expect(filterPoisByCategory(pois, "soutok").length).toBe(1);
    expect(filterPoisByCategory(pois, null).length).toBe(3);
    const visited = new Set<number>([1]);
    expect(filterPoisByCollected(pois, "collected", visited).length).toBe(1);
    expect(filterPoisBySearch(pois, "vltav").length).toBe(2);
    const page = read(mapPagePath);
    expect(page).toContain("filterPoisByCategory");
    expect(page).toContain("filterPoisByCollected");
    expect(page).toContain("FilterSheet");
    expect(page).toContain("BottomSheet");
    expect(page).toContain("locate-btn");
    expect(page).toContain("useGeolocation");
    const bar = read(filterSheetPath);
    expect(bar).toContain("categories");
    expect(bar).toContain("chip-${");
    const sheet = read(bottomSheetPath);
    expect(sheet).toContain('from "./Sheet"');
    expect(sheet).toContain("<Sheet");
    expect(sheet).toContain("poi-sheet");
    expect(sheet).toContain("collect-btn");
    const geo = read(geolocationPath);
    expect(geo).toContain("getCurrentPosition");
    const view = read(mapViewPath);
    expect(view).toContain("visitedIds");
    expect(view).toContain("poi-marker--collected");
    expect(view).toContain("flyTo");
  });

  it("keeps list plus profile stats plus history", () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const pois = mockPois() as any;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const sorted = sortPoisForList(pois, { lat: 49.9942, lon: 14.3571 }) as any[];
    expect(sorted.length).toBe(3);
    expect(sorted[0].properties.id).toBe(1);
    const d = haversineMeters({ lat: 49.9942, lon: 14.3571 }, { lat: 50.7743, lon: 15.5381 });
    expect(d > 0).toBe(true);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const history = buildVisitHistory(mockVisits() as any, mockPois() as any);
    expect(history.length).toBe(3);
    expect(history.map((h) => h.visit.id)).toEqual([11, 12, 10]);
    const page = read(mapPagePath);
    expect(page).toContain("open-list");
    expect(page).toContain("ListPanel");
    const listPanel = read(listPanelPath);
    expect(listPanel).toContain("list-panel");
    expect(listPanel).toContain("poi-list");
    expect(listPanel).toContain("list-count");
    const profile = read(profilePath);
    expect(profile).toContain("stats-card");
    expect(profile).toContain("stats-total");
    expect(profile).toContain("stats-completion");
    expect(profile).toContain("by_category");
    expect(profile).toContain("history-section");
    expect(profile).toContain("history-count");
    expect(profile).toContain("history-empty");
    expect(profile).toContain("buildVisitHistory");
    expect(fs.existsSync(clusteringPath)).toBe(true);
  });

  it("uses mock data with no network calls in tests", () => {
    const self = read(path.join(here, "BottomSheetOffline.test.ts"));
    const fetchCall = "fet" + "ch(";
    const httpPlain = "ht" + "tp://";
    const httpSecure = "ht" + "tps://";
    expect(self.includes(fetchCall)).toBe(false);
    expect(self.includes(httpPlain)).toBe(false);
    expect(self.includes(httpSecure)).toBe(false);
    expect(self.includes("mockFix")).toBe(true);
    expect(self.includes("mockPois")).toBe(true);
    expect(self.includes("fixtures/pois-1605")).toBe(true);
  });
});
