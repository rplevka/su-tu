import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const mobileRoot = path.resolve(here, "..");
const enPath = path.join(mobileRoot, "..", "..", "packages", "shared", "src", "i18n", "en.ts");
const csPath = path.join(mobileRoot, "..", "..", "packages", "shared", "src", "i18n", "cs.ts");
const permissionsSource = path.join(mobileRoot, "src", "lib", "permissions.ts");

function makeMockStore() {
  const m = new Map();
  return {
    async getItemAsync(key) {
      return m.has(key) ? m.get(key) : null;
    },
    async setItemAsync(key, value) {
      m.set(key, value);
    },
    raw(key) {
      return m.has(key) ? m.get(key) : null;
    },
  };
}

function info(overrides = {}) {
  return {
    granted: false,
    canAskAgain: true,
    status: "undetermined",
    ...overrides,
  };
}

function statuses(overrides = {}) {
  return {
    location: info({ granted: true, status: "granted" }),
    notifications: info({ granted: true, status: "granted" }),
    camera: info({ granted: true, status: "granted" }),
    ...overrides,
  };
}

describe("permission model helpers", () => {
  it("maps granted, askable, and blocked permission states to row actions", async () => {
    const mod = await import("../src/lib/permissions.ts");
    assert.equal(mod.PERMISSIONS_ONBOARDING_SEEN_KEY, "permissions_onboarding_seen_v1");
    const granted = info({ granted: true, status: "granted" });
    const askable = info({ granted: false, canAskAgain: true, status: "undetermined" });
    const denied = info({ granted: false, canAskAgain: true, status: "denied" });
    const blocked = info({ granted: false, canAskAgain: false, status: "denied" });

    assert.equal(mod.permissionAction(granted), "none");
    assert.equal(mod.permissionAction(askable), "grant");
    assert.equal(mod.permissionAction(denied), "grant");
    assert.equal(mod.permissionAction(blocked), "settings");

    assert.equal(mod.permissionRowState(granted), "granted");
    assert.equal(mod.permissionRowState(askable), "missing");
    assert.equal(mod.permissionRowState(denied), "missing");
    assert.equal(mod.permissionRowState(blocked), "blocked");
  });

  it("requires location and notifications but never camera", async () => {
    const mod = await import("../src/lib/permissions.ts");
    assert.deepEqual(mod.missingRequiredPermissions(statuses()), []);
    assert.deepEqual(
      mod.missingRequiredPermissions(statuses({ camera: info({ status: "denied" }) })),
      [],
    );
    assert.deepEqual(
      mod.missingRequiredPermissions(
        statuses({
          location: info({ status: "denied" }),
          camera: info({ status: "denied" }),
        }),
      ),
      ["location"],
    );
    assert.deepEqual(
      mod.missingRequiredPermissions(
        statuses({
          location: info({ status: "denied" }),
          notifications: info({ status: "denied" }),
        }),
      ),
      ["location", "notifications"],
    );
  });

  it("auto-opens on first launch or when a required permission is missing", async () => {
    const mod = await import("../src/lib/permissions.ts");
    assert.equal(
      mod.shouldAutoOpenPermissionsDialog({ seen: false, statuses: statuses() }),
      true,
      "first launch must always explain permissions",
    );
    assert.equal(
      mod.shouldAutoOpenPermissionsDialog({ seen: true, statuses: statuses() }),
      false,
    );
    assert.equal(
      mod.shouldAutoOpenPermissionsDialog({
        seen: true,
        statuses: statuses({ camera: info({ status: "denied" }) }),
      }),
      false,
      "missing camera alone must not nag on startup",
    );
    assert.equal(
      mod.shouldAutoOpenPermissionsDialog({
        seen: true,
        statuses: statuses({ notifications: info({ status: "denied" }) }),
      }),
      true,
    );
  });

  it("persists the onboarding seen flag through SecureStore mock", async () => {
    const mod = await import("../src/lib/permissions.ts");
    const store = makeMockStore();
    globalThis.expoSecureStoreMock = store;
    try {
      assert.equal(await mod.loadPermissionsOnboardingSeen(), false);
      await mod.persistPermissionsOnboardingSeen();
      assert.equal(store.raw("permissions_onboarding_seen_v1"), "true");
      assert.equal(await mod.loadPermissionsOnboardingSeen(), true);
    } finally {
      delete globalThis.expoSecureStoreMock;
    }
  });

  it("tolerates missing or throwing SecureStore storage", async () => {
    const mod = await import("../src/lib/permissions.ts");
    const throwing = {
      async getItemAsync() {
        throw new Error("denied");
      },
      async setItemAsync() {
        throw new Error("denied");
      },
    };
    globalThis.expoSecureStoreMock = throwing;
    try {
      assert.equal(await mod.loadPermissionsOnboardingSeen(), false);
      await mod.persistPermissionsOnboardingSeen();
    } finally {
      delete globalThis.expoSecureStoreMock;
    }
  });
});

describe("permissions copy", () => {
  const requiredKeys = [
    "permissions.title",
    "permissions.intro",
    "permissions.location",
    "permissions.locationReason",
    "permissions.notifications",
    "permissions.notificationsReason",
    "permissions.camera",
    "permissions.cameraReason",
    "permissions.grant",
    "permissions.openSettings",
    "permissions.granted",
    "permissions.blocked",
    "permissions.notNow",
    "permissions.cameraTitle",
    "detail.useCamera",
  ];

  it("defines localized permission copy in English and Czech", () => {
    const en = fs.readFileSync(enPath, "utf8");
    const cs = fs.readFileSync(csPath, "utf8");
    for (const key of requiredKeys) {
      assert.ok(en.includes(`"${key}"`), `missing en key ${key}`);
      assert.ok(cs.includes(`"${key}"`), `missing cs key ${key}`);
    }
    assert.ok(fs.existsSync(permissionsSource));
  });
});
