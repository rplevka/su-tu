import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const mobileRoot = path.resolve(here, "..");
const hookPath = path.join(mobileRoot, "src", "hooks", "usePendingVisitSync.ts");
const appPath = path.join(mobileRoot, "src", "App.tsx");
const pendingPath = path.join(mobileRoot, "src", "lib", "pendingVisits.ts");
const mapPath = path.join(mobileRoot, "src", "screens", "MapScreen.tsx");
const packagePath = path.join(mobileRoot, "package.json");

function makeMockStore() {
  const map = new Map();
  return {
    async getItemAsync(key) {
      return map.has(key) ? map.get(key) : null;
    },
    async setItemAsync(key, value) {
      map.set(key, value);
    },
    async deleteItemAsync(key) {
      map.delete(key);
    },
  };
}

function payload(overrides = {}) {
  return {
    poi_id: 1,
    lat: 49.9942,
    lon: 14.3571,
    accuracy: 8,
    timestamp: "2026-12-29T10:00:00.000Z",
    client_uuid: "sync-uuid-1",
    is_mock: false,
    speed_mps: null,
    ...overrides,
  };
}

class RetryableError extends Error {
  constructor(status) {
    super(`HTTP ${status}`);
    this.status = status;
  }
}

describe("mobile offline queue sync", () => {
  it("replays offline visits with offline flag and original timestamp", async () => {
    const mod = await import("../src/lib/pendingVisits.ts");
    globalThis.expoSecureStoreMock = makeMockStore();
    await mod.savePendingVisits([]);
    const original = payload({ client_uuid: "sync-uuid-offline", timestamp: "2026-12-28T08:15:30.000Z" });
    await mod.enqueuePendingVisit(original);

    const seen = [];
    const syncedEvents = [];
    const unsubscribe = mod.subscribeSyncedVisits((visits) => syncedEvents.push(visits));
    const result = await mod.syncPendingVisits(async (input) => {
      seen.push(input);
      return {
        id: 99,
        poi_id: input.poi_id,
        was_already_collected: false,
        distance_m: 5,
        visited_at: input.timestamp,
      };
    });
    unsubscribe();

    assert.equal(seen.length, 1);
    assert.equal(seen[0].offline, true);
    assert.equal(seen[0].timestamp, "2026-12-28T08:15:30.000Z");
    assert.equal(seen[0].client_uuid, "sync-uuid-offline");
    assert.equal(result.synced.length, 1);
    assert.equal(result.remaining.length, 0);
    assert.equal(syncedEvents.length, 1);
    assert.equal(syncedEvents[0][0].poi_id, 1);
    assert.deepEqual(await mod.loadPendingVisits(), []);
    delete globalThis.expoSecureStoreMock;
  });

  it("keeps auth retryable failures and drops validation failures", async () => {
    const mod = await import("../src/lib/pendingVisits.ts");
    globalThis.expoSecureStoreMock = makeMockStore();
    await mod.savePendingVisits([]);
    assert.equal(mod.isRetryableVisitError(new RetryableError(401)), true);
    assert.equal(mod.isNonRetryableVisitError(new RetryableError(401)), false);
    assert.equal(mod.isRetryableVisitError(new RetryableError(403)), true);
    assert.equal(mod.isRetryableVisitError(new RetryableError(400)), false);
    assert.equal(mod.isNonRetryableVisitError(new RetryableError(400)), true);

    await mod.enqueuePendingVisit(payload({ client_uuid: "sync-uuid-auth" }));
    const authResult = await mod.syncPendingVisits(async () => {
      throw new RetryableError(401);
    });
    assert.equal(authResult.remaining.length, 1);
    assert.equal(authResult.synced.length, 0);

    const dropResult = await mod.syncPendingVisits(async () => {
      throw new RetryableError(400);
    });
    assert.equal(dropResult.remaining.length, 0);
    assert.equal(dropResult.dropped.length, 1);
    delete globalThis.expoSecureStoreMock;
  });

  it("serializes concurrent enqueues without losing visits", async () => {
    const mod = await import("../src/lib/pendingVisits.ts");
    globalThis.expoSecureStoreMock = makeMockStore();
    await mod.savePendingVisits([]);
    await Promise.all([
      mod.enqueuePendingVisit(payload({ client_uuid: "concurrent-a" })),
      mod.enqueuePendingVisit(payload({ client_uuid: "concurrent-b" })),
    ]);
    const stored = await mod.loadPendingVisits();
    assert.deepEqual(
      stored.map((item) => item.client_uuid).sort(),
      ["concurrent-a", "concurrent-b"],
    );
    delete globalThis.expoSecureStoreMock;
  });

  it("wires global mobile sync to network and app state changes", () => {
    const hook = fs.readFileSync(hookPath, "utf8");
    const app = fs.readFileSync(appPath, "utf8");
    const pending = fs.readFileSync(pendingPath, "utf8");
    const map = fs.readFileSync(mapPath, "utf8");
    const pkg = JSON.parse(fs.readFileSync(packagePath, "utf8"));
    assert.ok(pkg.dependencies["expo-network"], "missing expo-network dependency");
    assert.ok(hook.includes('from "expo-network"'));
    assert.ok(hook.includes("addNetworkStateListener"));
    assert.ok(hook.includes("getNetworkStateAsync"));
    assert.ok(hook.includes("AppState.addEventListener"));
    assert.ok(hook.includes("subscribeSyncedVisits"));
    assert.ok(hook.includes("subscribePendingVisitsChanged"));
    assert.ok(hook.includes("syncPendingVisits"));
    assert.ok(hook.includes("setInterval"));
    assert.ok(pending.includes("offline: true"), "replay must send offline flag");
    assert.ok(pending.includes("subscribeSyncedVisits"));
    assert.ok(app.includes("usePendingVisitSync"));
    assert.ok(map.includes("syncPendingVisits"));
  });
});
