// @ts-nocheck
import { describe, it, expect, vi, afterEach } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { patchPoi, fetchPoiById } from "../lib/api";
import { AdminPage } from "./AdminPage";

const here = path.dirname(fileURLToPath(import.meta.url));
const apiPath = path.join(here, "..", "lib", "api.ts");
const pagePath = path.join(here, "AdminPage.tsx");
const apiSrc = fs.readFileSync(apiPath, "utf8");
const pageSrc = fs.readFileSync(pagePath, "utf8");

afterEach(() => {
  vi.unstubAllGlobals();
});

function makePoi(id: number, lon: number, lat: number) {
  return {
    type: "Feature",
    geometry: { type: "Point", coordinates: [lon, lat] },
    properties: {
      id,
      slug: null,
      name: `POI ${id}`,
      category_id: 1,
      category_slug: "soutok",
      source: "manual",
      confidence: "high",
      status: "published",
      metadata: {},
    },
  };
}

describe("admin published-POI move-pin api client (patchPoi)", () => {
  it("exposes patchPoi calling PATCH /admin/pois/{id} with lat/lon validation", () => {
    expect(typeof patchPoi).toBe("function");
    expect(apiSrc).toContain("patchPoi");
    expect(apiSrc).toContain("/admin/pois/");
    expect(patchPoi.toString()).toContain("/admin/pois/");
    expect(patchPoi.toString()).toContain("PATCH");
  });

  it("mocked move of poi 1 to 50.11, 14.61 succeeds and refetches", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    let stored = { lon: 14.6, lat: 50.1 };
    const netMock = vi.fn(async (url: unknown, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      const u = String(url);
      const method = (init?.method ?? "GET").toUpperCase();
      if (u.includes("/admin/pois/1") && method === "PATCH") {
        const body = JSON.parse(String(init?.body ?? "{}"));
        expect(body.lat).toBeCloseTo(50.11, 5);
        expect(body.lon).toBeCloseTo(14.61, 5);
        stored = { lon: body.lon, lat: body.lat };
        return new Response(JSON.stringify({ poi: { id: 1, ...stored } }), { status: 200 });
      }
      if (/\/pois\/1(\?|$)/.test(u) && method === "GET") {
        return new Response(JSON.stringify(makePoi(1, stored.lon, stored.lat)), {
          status: 200,
        });
      }
      return new Response("not found", { status: 404 });
    });
    vi.stubGlobal("fetch", netMock);
    await patchPoi(1, { lat: 50.11, lon: 14.61 });
    const refetched = await fetchPoiById(1);
    expect(refetched.geometry.coordinates[1]).toBeCloseTo(50.11, 5);
    expect(refetched.geometry.coordinates[0]).toBeCloseTo(14.61, 5);
    expect(calls.length).toBe(2);
    expect(calls[0].init?.method).toBe("PATCH");
    expect(calls[0].url).toContain("/admin/pois/1");
  });

  it("mocked lat 100 is blocked client-side without network", async () => {
    const netMock = vi.fn(async () => new Response(JSON.stringify({}), { status: 200 }));
    vi.stubGlobal("fetch", netMock);
    await expect(patchPoi(1, { lat: 100, lon: 14.61 })).rejects.toThrow(/lat/i);
    expect(netMock).not.toHaveBeenCalled();
  });

  it("mocked lon 200 returns error state without network", async () => {
    const netMock = vi.fn(async () => new Response(JSON.stringify({}), { status: 200 }));
    vi.stubGlobal("fetch", netMock);
    await expect(patchPoi(1, { lat: 50.11, lon: 200 })).rejects.toThrow(/lon/i);
    expect(netMock).not.toHaveBeenCalled();
    // Server-side failure shape also surfaces as error state
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ detail: "invalid" }), { status: 422 })),
    );
    await expect(patchPoi(1, { lat: 50.11, lon: 14.61 })).rejects.toThrow(/422/);
  });
});

describe("AdminPage move-pin correction section", () => {
  it("keeps pending list plus approve plus reject plus denied states", () => {
    for (const id of ["admin-page", "admin-denied", "staging-list", "approve-", "reject-", "admin-error"]) {
      expect(pageSrc).toContain(id);
    }
    for (const fn of ["fetchMe", "listStaging", "reviewStaging"]) {
      expect(pageSrc).toContain(fn);
    }
  });

  it("adds move-pin section wiring patchPoi plus fetchPoiById with success plus error states", () => {
    for (const token of ["patchPoi", "fetchPoiById", "move"]) {
      expect(pageSrc).toContain(token);
    }
    const src = AdminPage.toString();
    expect(src).toContain("patchPoi");
    expect(src).toContain("fetchPoiById");
  });
});
