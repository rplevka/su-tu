import { describe, expect, it, vi, afterEach } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { VisitApiError } from "./api";
import {
  enqueuePendingVisit,
  loadPendingVisits,
  savePendingVisits,
  subscribeSyncedVisits,
  syncPendingVisits,
} from "./pendingVisits";

const here = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(here, "../..");
const hookPath = path.join(webRoot, "src", "hooks", "usePendingVisitSync.ts");
const appPath = path.join(webRoot, "src", "App.tsx");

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

function payload(overrides: Record<string, unknown> = {}) {
  return {
    poi_id: 1,
    lat: 49.9942,
    lon: 14.3571,
    accuracy: 8,
    timestamp: "2026-12-28T08:15:30.000Z",
    client_uuid: "web-sync-1",
    is_mock: false,
    speed_mps: null,
    ...overrides,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("web offline queue sync", () => {
  it("sends offline true with original timestamp and emits synced visits", async () => {
    vi.stubGlobal("localStorage", makeMemStorage());
    savePendingVisits([]);
    enqueuePendingVisit(payload());
    const seen: Array<Record<string, unknown>> = [];
    const events: Array<Array<Record<string, unknown>>> = [];
    const unsubscribe = subscribeSyncedVisits((visits) => {
      events.push(visits as unknown as Array<Record<string, unknown>>);
    });
    const result = await syncPendingVisits(async (input) => {
      seen.push(input as unknown as Record<string, unknown>);
      return {
        id: 7,
        poi_id: input.poi_id,
        was_already_collected: false,
        distance_m: 4,
        visited_at: input.timestamp,
      };
    });
    unsubscribe();
    expect(seen).toHaveLength(1);
    expect(seen[0].offline).toBe(true);
    expect(seen[0].timestamp).toBe("2026-12-28T08:15:30.000Z");
    expect(seen[0].client_uuid).toBe("web-sync-1");
    expect(result.synced).toHaveLength(1);
    expect(result.remaining).toEqual([]);
    expect(events).toHaveLength(1);
    expect(loadPendingVisits()).toEqual([]);
  });

  it("keeps auth failures queued and drops validation failures", async () => {
    vi.stubGlobal("localStorage", makeMemStorage());
    savePendingVisits([]);
    enqueuePendingVisit(payload({ client_uuid: "web-sync-auth" }));
    const authError = new VisitApiError(
      401,
      { code: "UNAUTHORIZED", type: "unauthorized", title: "Unauthorized", detail: "login" },
      {},
    );
    const authResult = await syncPendingVisits(async () => {
      throw authError;
    });
    expect(authResult.remaining).toHaveLength(1);

    const badError = new VisitApiError(
      400,
      { code: "TOO_FAR", type: "too-far", title: "Too far", detail: "far" },
      {},
    );
    const dropResult = await syncPendingVisits(async () => {
      throw badError;
    });
    expect(dropResult.remaining).toEqual([]);
    expect(dropResult.dropped).toHaveLength(1);
  });

  it("wires global online sync in App", () => {
    const hook = fs.readFileSync(hookPath, "utf8");
    const app = fs.readFileSync(appPath, "utf8");
    expect(hook).toContain('addEventListener("online"');
    expect(hook).toContain('addEventListener("visibilitychange"');
    expect(hook).toContain("setInterval");
    expect(hook).toContain("syncPendingVisits");
    expect(hook).toContain("subscribeSyncedVisits");
    expect(hook).toContain("subscribePendingVisitsChanged");
    expect(hook).toContain("invalidateQueries");
    expect(app).toContain("usePendingVisitSync");
  });
});
