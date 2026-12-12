import { describe, it, expect, vi, afterEach } from "vitest";
import { fetchPoiMap, fetchPoisNear, fetchPois } from "./api";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("POI map and near API clients", () => {
  it("fetchPoiMap sends bbox/zoom and parses clusters", async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: unknown) => {
        calls.push(String(url));
        return json({
          type: "FeatureCollection",
          mode: "clusters",
          features: [],
          total: 0,
          bbox: "12,48,19,51",
          zoom: 7,
          truncated: false,
        });
      })
    );
    const res = await fetchPoiMap({ bbox: "12,48,19,51", zoom: 7 });
    expect(res.mode).toBe("clusters");
    expect(calls[0]).toContain("/pois/map?");
    expect(calls[0]).toContain("bbox=12%2C48%2C19%2C51");
    expect(calls[0]).toContain("zoom=7");
    expect(calls[0]).toContain("status=published");
    expect(calls[0]).not.toContain("collected=");
  });

  it("fetchPoiMap sends collected when not all", async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: unknown) => {
        calls.push(String(url));
        return json({
          type: "FeatureCollection",
          mode: "points",
          features: [],
          total: 0,
          bbox: "12,48,19,51",
          zoom: 15,
          truncated: false,
        });
      })
    );
    await fetchPoiMap({ bbox: "12,48,19,51", zoom: 15, collected: "not_collected" });
    expect(calls[0]).toContain("collected=not_collected");
  });

  it("fetchPoisNear sends radius and limit", async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: unknown) => {
        calls.push(String(url));
        return json({ type: "FeatureCollection", features: [], total: 0, limit: 100, offset: 0 });
      })
    );
    await fetchPoisNear({ lat: 49.8, lon: 15.5, radiusM: 500000, limit: 100 });
    expect(calls[0]).toContain("/pois/near?");
    expect(calls[0]).toContain("radius_m=500000");
    expect(calls[0]).toContain("limit=100");
  });

  it("fetchPois sends collected for search", async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: unknown) => {
        calls.push(String(url));
        return json({ type: "FeatureCollection", features: [], total: 0, limit: 100, offset: 0 });
      })
    );
    await fetchPois({ search: "vltava", collected: "collected", limit: 100 });
    expect(calls[0]).toContain("collected=collected");
  });
});
