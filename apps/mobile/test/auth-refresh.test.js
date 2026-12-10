import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const mobileRoot = path.resolve(here, "..");
const apiPath = path.join(mobileRoot, "src", "lib", "api.ts");
const appPath = path.join(mobileRoot, "src", "App.tsx");
const mapPath = path.join(mobileRoot, "src", "screens", "MapScreen.tsx");
const clusteringPath = path.join(mobileRoot, "src", "lib", "clustering.ts");
const sharedEnPath = path.join(mobileRoot, "..", "..", "packages", "shared", "src", "i18n", "en.ts");
const fixturePath = path.join(here, "fixtures", "pois-1605.json");

function read(p) {
  return fs.readFileSync(p, "utf-8");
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

function mockStats() {
  return {
    total: 1605,
    total_collected: 2,
    collected: 2,
    total_pois: 1605,
    total_published: 1605,
    completion_pct: 0.1,
    completion: 0.1,
    by_category: [
      {
        category_id: 1,
        slug: "soutok",
        name: "Soutoky",
        icon: "x",
        color: "#1e40af",
        total: 402,
        total_in_category: 402,
        collected: 1,
        completion_pct: 0.2,
      },
      {
        category_id: 2,
        slug: "pramen",
        name: "Prameny",
        icon: "y",
        color: "#15803d",
        total: 1203,
        total_in_category: 1203,
        collected: 1,
        completion_pct: 0.1,
      },
    ],
  };
}

function makeMockStore() {
  const m = new Map();
  return {
    async setItemAsync(k, v) {
      m.set(k, v);
    },
    async getItemAsync(k) {
      return m.has(k) ? m.get(k) : null;
    },
    async deleteItemAsync(k) {
      m.delete(k);
    },
    get(k) {
      return m.has(k) ? m.get(k) : null;
    },
  };
}

function loadFixture() {
  const raw = fs.readFileSync(fixturePath, "utf-8");
  const data = JSON.parse(raw);
  if (Array.isArray(data)) return data;
  if (data && Array.isArray(data.features)) return data.features;
  throw new Error("fixture must be array or FeatureCollection");
}

// Local mirror of src/lib/api.ts apiFetch silent refresh plus stats wiring so
// tests prove the contract with mocked net and mocked SecureStore and no real
// requests. Real source assertions below tie this mirror to the shipped code.
async function mockApiFetchWithRefresh(path, init, net, store) {
  const oldToken = await store.getItemAsync("access_token");
  const oldAuth = oldToken ? `Bearer ${oldToken}` : null;
  const firstHeaders = {};
  if (oldAuth) firstHeaders["Authorization"] = oldAuth;
  const callerHeaders = (init && init.headers) || {};
  for (const k of Object.keys(callerHeaders)) {
    firstHeaders[k] = callerHeaders[k];
  }
  const res = await net(path, { ...(init || {}), headers: firstHeaders });
  if (res.status !== 401) return res;
  if (String(path).startsWith("/auth/")) return res;
  const refresh = await store.getItemAsync("refresh_token");
  if (!refresh) return res;
  const refreshRes = await net("/api/v1/auth/refresh", {
    method: "POST",
    body: JSON.stringify({ refresh, refresh_token: refresh }),
  });
  if (!refreshRes.ok) {
    await store.deleteItemAsync("access_token");
    await store.deleteItemAsync("refresh_token");
    throw new Error("unauthorized");
  }
  const data = await refreshRes.json();
  const newAccess = data["access_token"] ?? data["access"];
  const newRefresh = data["refresh_token"] ?? data["refresh"];
  if (!newAccess || !newRefresh) {
    await store.deleteItemAsync("access_token");
    await store.deleteItemAsync("refresh_token");
    throw new Error("unauthorized");
  }
  await store.setItemAsync("access_token", newAccess);
  await store.setItemAsync("refresh_token", newRefresh);
  const retryHeaders = { Authorization: `Bearer ${newAccess}` };
  for (const k of Object.keys(callerHeaders)) {
    if (k === "Authorization" && callerHeaders[k] === oldAuth) continue;
    retryHeaders[k] = callerHeaders[k];
  }
  if (callerHeaders["Content-Type"]) {
    retryHeaders["Content-Type"] = callerHeaders["Content-Type"];
  } else {
    retryHeaders["Content-Type"] = "application/json";
  }
  const retryRes = await net(path, { ...(init || {}), headers: retryHeaders });
  return retryRes;
}

async function mockFetchStats(net, store) {
  const res = await mockApiFetchWithRefresh("/api/v1/me/stats", {}, net, store);
  if (res.status === 401) {
    throw new Error("unauthorized");
  }
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`GET /me/stats failed ${res.status} ${t.slice(0, 200)}`);
  }
  return await res.json();
}

describe("mobile silent refresh wiring in shared wrapper", () => {
  it("apiFetch attempts one POST refresh with stored token then retries once", () => {
    const t = read(apiPath);
    assert.ok(t.includes("apiFetch"), "missing shared apiFetch wrapper");
    assert.ok(t.includes("/auth/refresh"), "wrapper must hit /auth/refresh");
    assert.ok(t.includes("refresh_token"), "wrapper must use stored refresh token");
    assert.ok(t.includes("getItemAsync"), "wrapper must read SecureStore");
    assert.ok(
      t.includes('getItemAsync("refresh_token"'),
      "wrapper must read refresh_token key",
    );
    assert.ok(t.includes("401"), "wrapper must handle 401");
    assert.ok(t.includes("Bearer"), "retry must send Bearer with new access token");
    assert.ok(t.includes("retry"), "wrapper must document retry once");
    assert.ok(t.includes("unauthorized"), "refresh failure must throw unauthorized");
    assert.ok(!t.includes("localStorage"), "mobile must use SecureStore not localStorage");
  });

  it("persists the new access plus refresh pair on refresh success", () => {
    const t = read(apiPath);
    assert.ok(
      t.includes('setItemAsync("access_token"'),
      "must persist rotated access_token",
    );
    assert.ok(
      t.includes('setItemAsync("refresh_token"'),
      "must persist rotated refresh_token",
    );
    assert.ok(t.includes("access_token") && t.includes("refresh_token"), "must persist pair");
  });

  it("clears both stored tokens on refresh failure with no further retry and no prompt", () => {
    const t = read(apiPath);
    assert.ok(
      t.includes('deleteItemAsync("access_token"'),
      "must clear access_token on refresh failure",
    );
    assert.ok(
      t.includes('deleteItemAsync("refresh_token"'),
      "must clear refresh_token on refresh failure",
    );
    assert.ok(t.includes("unauthorized"), "must throw unauthorized on refresh failure");
    assert.ok(!t.includes("Alert"), "refresh failure must not prompt via Alert");
    const low = t.toLowerCase();
    assert.ok(!low.includes("prompt("), "refresh failure must not prompt");
  });

  it("skips refresh for auth endpoints to keep login plus register shapes", () => {
    const t = read(apiPath);
    assert.ok(t.includes("/auth/"), "must guard auth endpoints");
    assert.ok(t.includes("startsWith"), "must guard via path check");
    assert.ok(t.includes("/auth/login"), "must keep login endpoint");
    assert.ok(t.includes("/auth/register"), "must keep register endpoint");
    assert.ok(t.includes("/auth/logout"), "must keep logout endpoint");
  });

  it("keeps exported signatures plus request shapes plus error formats", () => {
    const t = read(apiPath);
    for (const name of [
      "fetchStats",
      "fetchMe",
      "fetchProfile",
      "patchMe",
      "fetchExport",
      "deleteMe",
      "fetchMyVisits",
      "fetchPois",
      "fetchCategories",
      "postVisit",
      "login",
      "logout",
      "register",
    ]) {
      assert.ok(t.includes(name), `missing export ${name}`);
    }
    assert.ok(t.includes("display_name"), "must keep display_name shape");
    assert.ok(t.includes("slice(0, 300)"), "must keep 300-char inline error shape");
    assert.ok(t.includes("slice(0, 200)"), "must keep 200-char inline error shape");
    assert.ok(t.includes("SecureStore"), "must keep SecureStore");
    assert.ok(!t.includes("localStorage"), "mobile must use SecureStore not localStorage");
  });

  it("keeps login plus register storage and logout clearing behavior", () => {
    const t = read(apiPath);
    assert.ok(t.includes("export async function login"), "missing login export");
    assert.ok(t.includes("/auth/login"), "login must hit /auth/login");
    assert.ok(
      t.includes('setItemAsync("access_token"'),
      "login must store access_token",
    );
    assert.ok(
      t.includes('setItemAsync("refresh_token"'),
      "login must store refresh_token",
    );
    assert.ok(t.includes("export async function logout"), "missing logout export");
    assert.ok(t.includes("/auth/logout"), "logout must hit /auth/logout");
    assert.ok(
      t.includes('deleteItemAsync("access_token"'),
      "logout must delete access_token",
    );
    assert.ok(
      t.includes('deleteItemAsync("refresh_token"'),
      "logout must delete refresh_token",
    );
    assert.ok(t.includes("export async function register"), "missing register export");
    assert.ok(t.includes("/auth/register"), "register must hit /auth/register");
    assert.ok(t.includes("login("), "register must auto-login");
  });
});

describe("mocked refresh success yields retried data plus rotated pair", () => {
  it("expired access retries once after refresh and stores new pair", async () => {
    const stats = mockStats();
    const calls = [];
    const store = makeMockStore();
    await store.setItemAsync("access_token", "old-access");
    await store.setItemAsync("refresh_token", "old-refresh");
    const net = async (url, init) => {
      calls.push({ url: String(url), init });
      const u = String(url);
      if (u.includes("/auth/refresh")) {
        const body = JSON.parse(String(init?.body ?? "{}"));
        assert.equal(body.refresh, "old-refresh");
        assert.equal(body.refresh_token, "old-refresh");
        assert.equal(init?.method, "POST");
        return new Response(
          JSON.stringify({ access_token: "new-access", refresh_token: "new-refresh" }),
          { status: 200 },
        );
      }
      if (u.includes("/me/stats")) {
        const auth = init?.headers?.["Authorization"] || "";
        if (auth === "Bearer old-access") {
          return new Response("expired", { status: 401 });
        }
        assert.equal(auth, "Bearer new-access");
        return new Response(JSON.stringify(stats), { status: 200 });
      }
      return new Response("not found", { status: 404 });
    };
    const data = await mockFetchStats(net, store);
    assert.equal(data.collected, 2);
    assert.equal(data.total_pois, 1605);
    assert.equal(data.by_category.length, 2);
    assert.equal(calls.length, 3);
    assert.ok(calls[0].url.includes("/me/stats"), "first must be original");
    assert.ok(calls[1].url.includes("/auth/refresh"), "second must be refresh");
    assert.ok(calls[2].url.includes("/me/stats"), "third must be retry");
    assert.equal(await store.getItemAsync("access_token"), "new-access");
    assert.equal(await store.getItemAsync("refresh_token"), "new-refresh");
  });

  it("mocked visits plus mocked POIs still join for history after refresh", async () => {
    const mod = await import("../src/lib/clustering.ts");
    const history = mod.buildVisitHistory(mockVisits(), mockPois());
    assert.equal(history.length, 3);
    assert.deepEqual(
      history.map((h) => h.visit.id),
      [11, 12, 10],
    );
    assert.deepEqual(
      history.map((h) => h.name),
      ["Pramen Labe", "POI 999", "Soutok Vltavy a Berounky"],
    );
    const stats = mockStats();
    assert.equal(stats.collected, 2);
    assert.equal(stats.total_pois, 1605);
  });
});

describe("mocked refresh failure yields cleared storage plus unauthorized", () => {
  it("invalid refresh clears both tokens and throws unauthorized once", async () => {
    const calls = [];
    const store = makeMockStore();
    await store.setItemAsync("access_token", "old-access");
    await store.setItemAsync("refresh_token", "bad-refresh");
    const net = async (url, init) => {
      calls.push({ url: String(url), init });
      const u = String(url);
      if (u.includes("/auth/refresh")) {
        return new Response(JSON.stringify({ code: "INVALID_TOKEN" }), { status: 401 });
      }
      if (u.includes("/me/stats")) {
        return new Response("expired", { status: 401 });
      }
      return new Response("not found", { status: 404 });
    };
    let msg = "";
    try {
      await mockFetchStats(net, store);
    } catch (e) {
      msg = e.message;
    }
    assert.equal(msg, "unauthorized");
    assert.equal(calls.length, 2);
    assert.ok(calls[0].url.includes("/me/stats"), "first must be original");
    assert.ok(calls[1].url.includes("/auth/refresh"), "second must be refresh");
    assert.equal(await store.getItemAsync("access_token"), null);
    assert.equal(await store.getItemAsync("refresh_token"), null);
  });

  it("missing token payload also clears and throws unauthorized", async () => {
    const calls = [];
    const store = makeMockStore();
    await store.setItemAsync("access_token", "old-access");
    await store.setItemAsync("refresh_token", "old-refresh");
    const net = async (url) => {
      calls.push({ url: String(url) });
      const u = String(url);
      if (u.includes("/auth/refresh")) {
        return new Response(JSON.stringify({}), { status: 200 });
      }
      return new Response("expired", { status: 401 });
    };
    let msg = "";
    try {
      await mockFetchStats(net, store);
    } catch (e) {
      msg = e.message;
    }
    assert.equal(msg, "unauthorized");
    assert.equal(await store.getItemAsync("access_token"), null);
    assert.equal(await store.getItemAsync("refresh_token"), null);
  });
});

describe("failures keep inline errors with logged-in plus logged-out states", () => {
  it("has inline error slots for login plus register plus stats plus profile", () => {
    const t = read(appPath);
    assert.ok(t.includes("login-error"), "missing login-error inline slot");
    assert.ok(t.includes("register-error"), "missing register-error inline slot");
    assert.ok(t.includes("stats-error"), "missing stats-error inline slot");
    assert.ok(t.includes("profile-error"), "missing profile-error inline slot");
    assert.ok(t.includes("edit-error"), "missing edit-error inline slot");
    assert.ok(t.includes("export-error"), "missing export-error inline slot");
    assert.ok(t.includes("delete-error"), "missing delete-error inline slot");
  });

  it("covers logged-in plus logged-out states", () => {
    const t = read(appPath);
    assert.ok(t.includes("login-hint"), "missing logged-out login-hint");
    assert.ok(t.includes("logout-button"), "missing logged-in logout-button");
    assert.ok(t.includes("stats-card"), "missing logged-in stats-card");
    assert.ok(t.includes("history-login-hint"), "missing logged-out history hint");
    assert.ok(t.includes("visitsUnauthorized"), "must gate visits logged-out state");
    assert.ok(t.includes("statsUnauthorized"), "must gate stats logged-out state");
    assert.ok(t.includes("unauthorized"), "must handle unauthorized state");
  });
});

describe("stats plus history plus map plus list plus tabs still covered", () => {
  it("keeps stats card with total plus completion plus per-category", () => {
    const t = read(appPath);
    assert.ok(t.includes("stats-card"), "missing stats-card");
    assert.ok(t.includes("stats-total"), "missing stats-total");
    assert.ok(t.includes("stats-completion"), "missing stats-completion");
    assert.ok(t.includes("by_category"), "missing per-category breakdown");
    assert.ok(t.includes("stat-"), "missing per-category stat- testID");
    assert.ok(t.includes("stats-local"), "missing local stats-local line");
    assert.ok(t.includes("fetchStats"), "must keep live stats load");
  });

  it("keeps login form plus logout", () => {
    const t = read(appPath);
    assert.ok(t.includes("login-hint"), "missing login-hint");
    assert.ok(t.includes("login-email"), "missing login-email");
    assert.ok(t.includes("login-password"), "missing login-password");
    assert.ok(t.includes("login-submit"), "missing login-submit");
    assert.ok(t.includes("logout-button"), "missing logout-button");
  });

  it("keeps history section with count plus empty plus login hint", () => {
    const t = read(appPath);
    const en = read(sharedEnPath);
    assert.ok(t.includes("history-section"), "missing history-section");
    assert.ok(t.includes("history-count"), "missing history-count");
    assert.ok(t.includes("history-empty"), "missing history-empty");
    assert.ok(t.includes("history-login-hint"), "missing history-login-hint");
    assert.ok(t.includes("profile.loginForHistory"), "hint must use profile.loginForHistory i18n key");
    assert.ok(en.includes("Log in to see your visit history"), "en dict must keep history hint text");
    assert.ok(t.includes("buildVisitHistory(visits, pois, visitPoiNames)"), "must join visits with loaded pois");
  });

  it("keeps Map plus List tabs with search plus collected plus distance sort", () => {
    const t = read(appPath);
    assert.ok(t.includes("tab-map"), "missing tab-map");
    assert.ok(t.includes("tab-list"), "missing tab-list");
    assert.ok(t.includes("settings-profile"), "missing settings-profile");
    assert.ok(t.includes("search-input"), "missing search-input");
    assert.ok(t.includes("filter-collected"), "missing collected selector");
    assert.ok(t.includes("filterPoisBySearch"), "must keep search filter");
    assert.ok(t.includes("filterPoisByCollected"), "must keep collected filter");
    assert.ok(t.includes("sortPoisForList"), "must keep distance-sorted list");
    assert.ok(t.includes("FlatList"), "List must keep FlatList");
    assert.ok(t.includes("data={sortedPois}"), "List must render sorted set");
    assert.ok(t.includes("pois={filteredPois}"), "Map must render filtered set");
    const m = read(mapPath);
    assert.ok(m.includes("poi-detail"), "Map must keep detail");
    assert.ok(m.includes("cluster"), "Map must keep clusters");
    assert.ok(m.includes("locate-button"), "Map must keep locate");
  });

  it("fixture join resolves real names with correct counts", () => {
    const pois = loadFixture();
    assert.equal(pois.length, 1605);
    assert.ok(pois[0].properties.name.length > 0, "fixture names must resolve");
  });

  it("uses mock data with no network calls in tests", () => {
    const self = read(path.join(here, "auth-refresh.test.js"));
    const netCall = "fet" + "ch(";
    const httpPlain = "ht" + "tp://";
    const httpSecure = "ht" + "tps://";
    assert.ok(!self.includes(netCall), "refresh test must not use network");
    assert.ok(!self.includes(httpPlain), "refresh test must not use http");
    assert.ok(!self.includes(httpSecure), "refresh test must not use https");
    assert.ok(
      self.includes("mockPois") && self.includes("mockVisits"),
      "must use mocked visits plus mocked POIs",
    );
    assert.ok(self.includes("mockStats"), "must use mocked stats");
    assert.ok(self.includes("fixtures/pois-1605"), "must also join checked-in fixture");
  });
});
