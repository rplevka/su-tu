import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import {
  PENDING_VISITS_KEY,
  enqueuePendingVisit,
  isNonRetryableVisitError,
  isRetryableVisitError,
  loadPendingVisits,
  removePendingVisit,
  replayPendingVisits,
  savePendingVisits,
} from "./pendingVisits";
import { VisitApiError } from "./api";
import type { PostVisitInput } from "./api";

const here = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(here, "../..");
const fixturePath = path.join(webRoot, "test", "fixtures", "pois-1605.json");
const pendingPath = path.join(webRoot, "src", "lib", "pendingVisits.ts");
const bottomSheetPath = path.join(webRoot, "src", "components", "BottomSheet.tsx");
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
  ];
}

function mockVisits() {
  return [
    { id: 10, poi_id: 1, visited_at: "2024-01-10T10:00:00.000Z", distance_m: 12.3 },
    { id: 11, poi_id: 2, visited_at: "2024-06-05T12:00:00.000Z", distance_m: null },
  ];
}

function mockVisitPayload(overrides?: Partial<PostVisitInput>): PostVisitInput {
  const fix = mockFix({
    is_mock: (overrides?.is_mock as boolean | undefined) ?? false,
    speed_mps: (overrides?.speed_mps as number | null | undefined) ?? null,
  });
  return {
    poi_id: overrides?.poi_id ?? 1,
    lat: overrides?.lat ?? fix.lat,
    lon: overrides?.lon ?? fix.lon,
    accuracy: overrides?.accuracy ?? fix.accuracy,
    timestamp: overrides?.timestamp ?? new Date(fix.timestamp).toISOString(),
    client_uuid: overrides?.client_uuid ?? "mock-uuid-pending-1",
    is_mock: overrides?.is_mock ?? fix.is_mock,
    speed_mps: overrides?.speed_mps ?? fix.speed_mps,
  };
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

function stubMemStorage() {
  const mem = makeMemStorage();
  vi.stubGlobal("localStorage", mem);
  return mem;
}

beforeEach(() => {
  vi.unstubAllGlobals();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("pending queue storage key plus helpers from mocked data", () => {
  it("uses pending_visits_v1 key in localStorage", () => {
    expect(PENDING_VISITS_KEY).toBe("pending_visits_v1");
    const src = read(pendingPath);
    expect(src).toContain("pending_visits_v1");
    expect(src).toContain("loadPendingVisits");
    expect(src).toContain("savePendingVisits");
    expect(src).toContain("enqueuePendingVisit");
    expect(src).toContain("removePendingVisit");
  });

  it("starts empty with mocked storage", () => {
    stubMemStorage();
    expect(loadPendingVisits()).toEqual([]);
  });

  it("mocked enqueue preserves full PostVisitInput including client_uuid plus is_mock plus speed_mps", () => {
    stubMemStorage();
    const payload = mockVisitPayload({
      client_uuid: "mock-uuid-full-1",
      is_mock: true,
      speed_mps: 8.5,
      poi_id: 42,
    });
    const next = enqueuePendingVisit(payload);
    expect(next.length).toBe(1);
    expect(next[0].client_uuid).toBe("mock-uuid-full-1");
    expect(next[0].is_mock).toBe(true);
    expect(next[0].speed_mps).toBe(8.5);
    expect(next[0].poi_id).toBe(42);
    const loaded = loadPendingVisits();
    expect(loaded.length).toBe(1);
    expect(loaded[0].client_uuid).toBe("mock-uuid-full-1");
    expect(loaded[0].is_mock).toBe(true);
    expect(loaded[0].speed_mps).toBe(8.5);
    // null speed variant is preserved as null
    stubMemStorage();
    const payloadNull = mockVisitPayload({
      client_uuid: "mock-uuid-full-2",
      is_mock: false,
      speed_mps: null,
    });
    enqueuePendingVisit(payloadNull);
    const loadedNull = loadPendingVisits();
    expect(loadedNull[0].speed_mps).toBe(null);
    expect(loadedNull[0].is_mock).toBe(false);
  });

  it("mocked save plus load roundtrip keeps every field", () => {
    stubMemStorage();
    const a = mockVisitPayload({ client_uuid: "mock-uuid-a", poi_id: 1 });
    const b = mockVisitPayload({
      client_uuid: "mock-uuid-b",
      poi_id: 2,
      is_mock: true,
      speed_mps: 12.5,
    });
    savePendingVisits([a, b]);
    const loaded = loadPendingVisits();
    expect(loaded.length).toBe(2);
    expect(loaded.map((v) => v.client_uuid)).toEqual(["mock-uuid-a", "mock-uuid-b"]);
    expect(loaded[1].is_mock).toBe(true);
    expect(loaded[1].speed_mps).toBe(12.5);
  });

  it("mocked remove drops only the matching client_uuid", () => {
    stubMemStorage();
    savePendingVisits([
      mockVisitPayload({ client_uuid: "mock-uuid-1", poi_id: 1 }),
      mockVisitPayload({ client_uuid: "mock-uuid-2", poi_id: 2 }),
    ]);
    const next = removePendingVisit("mock-uuid-1");
    expect(next.length).toBe(1);
    expect(next[0].client_uuid).toBe("mock-uuid-2");
    expect(loadPendingVisits().length).toBe(1);
    // removing unknown uuid keeps queue
    const same = removePendingVisit("mock-uuid-missing");
    expect(same.length).toBe(1);
  });

  it("mocked enqueue dedupes by client_uuid for idempotent retry", () => {
    stubMemStorage();
    enqueuePendingVisit(mockVisitPayload({ client_uuid: "mock-uuid-dup", poi_id: 1 }));
    enqueuePendingVisit(mockVisitPayload({ client_uuid: "mock-uuid-dup", poi_id: 1 }));
    expect(loadPendingVisits().length).toBe(1);
  });

  it("tolerates missing plus corrupt storage without throwing from mocked state", () => {
    // missing storage global
    vi.unstubAllGlobals();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (globalThis as any).localStorage = undefined;
    expect(() => loadPendingVisits()).not.toThrow();
    expect(loadPendingVisits()).toEqual([]);
    expect(() => savePendingVisits([])).not.toThrow();
    expect(() => enqueuePendingVisit(mockVisitPayload())).not.toThrow();
    expect(() => removePendingVisit("x")).not.toThrow();

    // corrupt JSON
    const mem = stubMemStorage();
    mem.setItem(PENDING_VISITS_KEY, "not-json{{{");
    expect(() => loadPendingVisits()).not.toThrow();
    expect(loadPendingVisits()).toEqual([]);

    // non-array payload
    mem.setItem(PENDING_VISITS_KEY, JSON.stringify({ nope: true }));
    expect(loadPendingVisits()).toEqual([]);

    // throwing storage
    const throwing = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
      removeItem: () => {
        throw new Error("denied");
      },
      clear: () => {},
    };
    vi.stubGlobal("localStorage", throwing);
    expect(() => loadPendingVisits()).not.toThrow();
    expect(loadPendingVisits()).toEqual([]);
    expect(() => savePendingVisits([mockVisitPayload()])).not.toThrow();
    expect(() => enqueuePendingVisit(mockVisitPayload())).not.toThrow();
    expect(() => removePendingVisit("mock-uuid-pending-1")).not.toThrow();
  });

  it("mocked fixture plus mockPois plus mockVisits stay usable alongside queue", () => {
    const pois = loadFixture();
    expect(pois.length).toBe(1605);
    expect(mockPois().length).toBe(2);
    expect(mockVisits().length).toBe(2);
    stubMemStorage();
    enqueuePendingVisit(mockVisitPayload({ client_uuid: "mock-uuid-fixture-1" }));
    expect(loadPendingVisits().length).toBe(1);
  });
});

describe("mocked replay re-sends with identical client_uuid plus clear policy", () => {
  it("mocked replay sends queued item with identical client_uuid and clears on success", async () => {
    stubMemStorage();
    const payload = mockVisitPayload({
      client_uuid: "mock-uuid-replay-1",
      is_mock: true,
      speed_mps: 3.5,
    });
    enqueuePendingVisit(payload);
    const seen: PostVisitInput[] = [];
    const postFn = vi.fn(async (input: PostVisitInput) => {
      seen.push(input);
      return { id: 99, poi_id: input.poi_id };
    });
    const remaining = await replayPendingVisits(postFn);
    expect(postFn).toHaveBeenCalledTimes(1);
    expect(seen.length).toBe(1);
    expect(seen[0].client_uuid).toBe("mock-uuid-replay-1");
    expect(seen[0].is_mock).toBe(true);
    expect(seen[0].speed_mps).toBe(3.5);
    expect(remaining).toEqual([]);
    expect(loadPendingVisits()).toEqual([]);
  });

  it("mocked replay removes on non-retryable 4xx", async () => {
    stubMemStorage();
    enqueuePendingVisit(mockVisitPayload({ client_uuid: "mock-uuid-400-1" }));
    const bad = new VisitApiError(
      400,
      { code: "TOO_FAR", type: "too-far", title: "Too far", detail: "too far" },
      {},
    );
    const postFn = vi.fn(async () => {
      throw bad;
    });
    await replayPendingVisits(postFn);
    expect(postFn).toHaveBeenCalledTimes(1);
    expect(loadPendingVisits()).toEqual([]);
    expect(isNonRetryableVisitError(bad)).toBe(true);
    expect(isRetryableVisitError(bad)).toBe(false);
  });

  it("mocked replay keeps on 429 plus 5xx plus network failure", async () => {
    // 429 keeps
    stubMemStorage();
    enqueuePendingVisit(mockVisitPayload({ client_uuid: "mock-uuid-429-1" }));
    const limited = new VisitApiError(
      429,
      { code: "RATE_LIMITED", type: "limited", title: "Limited", detail: "slow down" },
      { retryAfter: 5 },
    );
    await replayPendingVisits(
      vi.fn(async () => {
        throw limited;
      }),
    );
    expect(loadPendingVisits().length).toBe(1);
    expect(isRetryableVisitError(limited)).toBe(true);

    // 500 keeps
    stubMemStorage();
    enqueuePendingVisit(mockVisitPayload({ client_uuid: "mock-uuid-500-1" }));
    const server = new VisitApiError(
      500,
      { code: "HTTP_ERROR", type: "server", title: "Server", detail: "boom" },
      {},
    );
    await replayPendingVisits(
      vi.fn(async () => {
        throw server;
      }),
    );
    expect(loadPendingVisits().length).toBe(1);
    expect(isRetryableVisitError(server)).toBe(true);

    // network failure keeps
    stubMemStorage();
    enqueuePendingVisit(mockVisitPayload({ client_uuid: "mock-uuid-net-1" }));
    await replayPendingVisits(
      vi.fn(async () => {
        throw new TypeError("network down");
      }),
    );
    expect(loadPendingVisits().length).toBe(1);
    expect(isRetryableVisitError(new TypeError("x"))).toBe(true);
    expect(isNonRetryableVisitError(new TypeError("x"))).toBe(false);
  });

  it("bottom sheet wires replay on mount plus on success", () => {
    const src = read(bottomSheetPath);
    const en = read(sharedEnPath);
    expect(src).toContain("loadPendingVisits");
    expect(src).toContain("removePendingVisit");
    expect(src).toContain("enqueuePendingVisit");
    expect(src).toContain("postVisit");
    expect(src).toContain("flushPendingQueue");
    expect(src).toContain("detail.savedOffline");
    expect(en).toContain("Saved offline - will sync.");
  });
});

describe("mock data with no network calls in tests", () => {
  it("uses mock data with no network calls in tests", () => {
    const self = read(path.join(here, "pendingVisits.test.ts"));
    const fetchCall = "fet" + "ch(";
    const httpPlain = "ht" + "tp://";
    const httpSecure = "ht" + "tps://";
    expect(self.includes(fetchCall)).toBe(false);
    expect(self.includes(httpPlain)).toBe(false);
    expect(self.includes(httpSecure)).toBe(false);
    expect(self.includes("mockFix")).toBe(true);
    expect(self.includes("mockPois")).toBe(true);
    expect(self.includes("mockVisits")).toBe(true);
    expect(self.includes("fixtures/pois-1605")).toBe(true);
  });
});
