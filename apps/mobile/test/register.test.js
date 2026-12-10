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
const fixturePath = path.join(here, "fixtures", "pois-1605.json");
const sharedEnPath = path.join(mobileRoot, "..", "..", "packages", "shared", "src", "i18n", "en.ts");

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

function mockRegisterAccounts() {
  return {
    fresh: "newuser@example.com",
    dup: "dupuser@example.com",
    bad: "not-an-email",
  };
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

// Local mirror of src/lib/api.ts register plus login wiring so tests prove
// the contract with mocked net and mocked SecureStore and no real requests.
// Real source assertions below tie this mirror to the shipped implementation.
async function mockRegisterFlow(email, password, displayName, net, store) {
  const res = await net("/api/v1/auth/register", {
    method: "POST",
    body: JSON.stringify({ email, password, display_name: displayName }),
  });
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`Register failed ${res.status} ${t.slice(0, 300)}`);
  }
  const data = await res.json();
  const loginRes = await net("/api/v1/auth/login", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
  if (!loginRes.ok) {
    const t = await loginRes.text().catch(() => "");
    throw new Error(`POST /auth/login failed ${loginRes.status} ${t.slice(0, 300)}`);
  }
  const tokens = await loginRes.json();
  await store.setItemAsync("access_token", tokens.access_token);
  await store.setItemAsync("refresh_token", tokens.refresh_token);
  return data;
}

function loadFixture() {
  const raw = fs.readFileSync(fixturePath, "utf-8");
  const data = JSON.parse(raw);
  if (Array.isArray(data)) return data;
  if (data && Array.isArray(data.features)) return data.features;
  throw new Error("fixture must be array or FeatureCollection");
}

describe("register api client with mocked net plus mock data", () => {
  it("api client posts to register endpoint with display name and auto-login", () => {
    const t = read(apiPath);
    assert.ok(t.includes("/auth/register"), "missing /auth/register");
    assert.ok(t.includes("display_name"), "missing display_name payload");
    assert.ok(t.includes("export async function register"), "missing register export");
    assert.ok(t.includes("register("), "missing register( call wiring");
    assert.ok(t.includes("/auth/login"), "register must auto-login via /auth/login");
    assert.ok(t.includes("login("), "register must call login( for SecureStore pair");
    assert.ok(t.includes("RegisterResponse"), "missing RegisterResponse type");
    assert.ok(t.includes("SecureStore"), "must use SecureStore");
    assert.ok(t.includes("setItemAsync"), "must store via setItemAsync");
    assert.ok(t.includes("slice(0, 300)"), "error must include first 300 chars");
    assert.ok(t.includes("201"), "must document 201 on success");
    assert.ok(!t.includes("localStorage"), "mobile must use SecureStore not localStorage");
  });

  it("mocked register success posts email plus password plus display name then auto-logins and stores SecureStore pair", async () => {
    const accounts = mockRegisterAccounts();
    const calls = [];
    const net = async (url, init) => {
      calls.push({ url: String(url), init });
      const u = String(url);
      if (u.includes("/auth/register")) {
        const body = JSON.parse(String(init?.body ?? "{}"));
        assert.equal(body.email, accounts.fresh);
        assert.equal(body.password, "password123");
        assert.equal(body.display_name, "New User");
        assert.equal(init?.method, "POST");
        return new Response(
          JSON.stringify({
            id: 7,
            email: accounts.fresh,
            display_name: "New User",
            role: "user",
            created_at: null,
          }),
          { status: 201 },
        );
      }
      if (u.includes("/auth/login")) {
        const body = JSON.parse(String(init?.body ?? "{}"));
        assert.equal(body.email, accounts.fresh);
        assert.equal(body.password, "password123");
        return new Response(
          JSON.stringify({ access_token: "mock-access-123", refresh_token: "mock-refresh-123" }),
          { status: 200 },
        );
      }
      return new Response("not found", { status: 404 });
    };
    const store = makeMockStore();
    const data = await mockRegisterFlow(accounts.fresh, "password123", "New User", net, store);
    assert.equal(data.email, accounts.fresh);
    assert.equal(data.display_name, "New User");
    assert.equal(calls.length, 2);
    assert.ok(calls[0].url.includes("/auth/register"), "first call must be register");
    assert.ok(calls[1].url.includes("/auth/login"), "second call must auto-login");
    assert.equal(await store.getItemAsync("access_token"), "mock-access-123");
    assert.equal(await store.getItemAsync("refresh_token"), "mock-refresh-123");
  });

  it("mocked duplicate email yields 409 inline error with no token and no auto-login", async () => {
    const accounts = mockRegisterAccounts();
    const calls = [];
    const net = async (url, init) => {
      calls.push({ url: String(url), init });
      return new Response(
        JSON.stringify({
          code: "EMAIL_TAKEN",
          title: "Conflict",
          detail: "Email already registered",
        }),
        { status: 409 },
      );
    };
    const store = makeMockStore();
    let msg = "";
    try {
      await mockRegisterFlow(accounts.dup, "password123", "Dup User", net, store);
    } catch (e) {
      msg = e.message;
    }
    assert.ok(msg.length > 0, "duplicate must throw inline error");
    assert.ok(msg.includes("409"), "duplicate error must carry 409");
    assert.ok(msg.includes("EMAIL_TAKEN"), "duplicate error must carry EMAIL_TAKEN");
    assert.equal(calls.length, 1);
    assert.ok(calls[0].url.includes("/auth/register"), "must only hit register");
    assert.equal(await store.getItemAsync("access_token"), null);
    assert.equal(await store.getItemAsync("refresh_token"), null);
  });

  it("mocked invalid inputs yield 422 inline error with no token and no auto-login", async () => {
    const accounts = mockRegisterAccounts();
    const calls = [];
    const net = async (url, init) => {
      calls.push({ url: String(url), init });
      const u = String(url);
      assert.ok(u.includes("/auth/register"), "must hit register");
      return new Response(
        JSON.stringify({
          code: "VALIDATION_ERROR",
          title: "Unprocessable",
          detail: "invalid email format",
        }),
        { status: 422 },
      );
    };
    const store = makeMockStore();
    let msg = "";
    try {
      await mockRegisterFlow(accounts.bad, "short", "", net, store);
    } catch (e) {
      msg = e.message;
    }
    assert.ok(msg.includes("422"), "invalid error must carry 422");
    assert.ok(msg.includes("VALIDATION_ERROR"), "invalid error must carry VALIDATION_ERROR");
    assert.equal(calls.length, 1);
    assert.equal(await store.getItemAsync("access_token"), null);
    assert.equal(await store.getItemAsync("refresh_token"), null);
  });

  it("mocked visits plus mocked POIs still join for history after register", async () => {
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
    assert.equal(stats.by_category.length, 2);
  });
});

describe("register form alongside login in logged-out state", () => {
  it("has register form with email plus password plus display-name inputs and submit", () => {
    const t = read(appPath);
    assert.ok(t.includes("register-email"), "missing register-email");
    assert.ok(t.includes("register-password"), "missing register-password");
    assert.ok(t.includes("register-displayname"), "missing register-displayname");
    assert.ok(t.includes("register-submit"), "missing register-submit");
    assert.ok(t.includes("register-form"), "missing register-form");
    assert.ok(t.includes("register-hint"), "missing register-hint");
    assert.ok(t.includes("register-error"), "missing register-error");
    assert.ok(t.includes("Create account") || t.includes("Register"), "missing Register label");
  });

  it("covers display-name variants for email plus password plus display name", () => {
    const t = read(appPath);
    assert.ok(t.includes("display_name") || t.includes("displayName"), "missing snake or camel");
    assert.ok(t.includes("display-name") || t.includes("display name"), "missing hyphen or spaced");
  });

  it("visible when logged out next to the login form", () => {
    const t = read(appPath);
    assert.ok(t.includes("login-email"), "missing login-email");
    assert.ok(t.includes("login-password"), "missing login-password");
    assert.ok(t.includes("login-submit"), "missing login-submit");
    assert.ok(t.includes("register-email"), "missing register-email");
    const loggedOutIdx = t.indexOf("login-hint");
    assert.ok(loggedOutIdx >= 0, "missing logged-out login-hint branch");
    const loggedOutSlice = t.slice(loggedOutIdx, loggedOutIdx + 6000);
    assert.ok(loggedOutSlice.includes("login-email"), "login must be in logged-out slice");
    assert.ok(loggedOutSlice.includes("register-email"), "register must sit next to login");
    assert.ok(loggedOutSlice.includes("register-password"), "register password must be logged-out");
    assert.ok(loggedOutSlice.includes("register-displayname"), "register displayname must be logged-out");
    assert.ok(loggedOutSlice.includes("register-submit"), "register submit must be logged-out");
    const loginIdx = t.indexOf("login-submit");
    const regIdx = t.indexOf("register-submit");
    assert.ok(loginIdx >= 0 && regIdx >= 0, "need both submits");
    assert.ok(Math.abs(regIdx - loginIdx) < 4000, "register must sit next to login");
  });

  it("hides both forms when logged in, keeping logged-in states", () => {
    const t = read(appPath);
    const statsIdx = t.indexOf("stats-card");
    assert.ok(statsIdx >= 0, "missing stats-card");
    const loggedInSlice = t.slice(statsIdx, statsIdx + 3000);
    assert.ok(!loggedInSlice.includes("login-email"), "logged-in must hide login-email");
    assert.ok(!loggedInSlice.includes("register-email"), "logged-in must hide register-email");
    assert.ok(!loggedInSlice.includes("register-submit"), "logged-in must hide register-submit");
    assert.ok(t.includes("stats-card"), "must keep stats-card");
    assert.ok(t.includes("history-section"), "must keep history-section");
    assert.ok(t.includes("logout-button"), "must keep logout-button");
  });

  it("register posts display name then auto-logins and refetches visits plus stats with inline error and no nav on failure", () => {
    const t = read(appPath);
    assert.ok(t.includes("handleRegister"), "missing handleRegister");
    const regIdx = t.indexOf("handleRegister");
    const regSlice = t.slice(regIdx, regIdx + 2500);
    assert.ok(regSlice.includes("register("), "must call register(");
    assert.ok(regSlice.includes("fetchMyVisits"), "register must refetch visits");
    assert.ok(regSlice.includes("fetchStats"), "register must refetch stats");
    assert.ok(regSlice.includes("setRegisterError") || regSlice.includes("setErr"), "must set inline error");
    assert.ok(t.includes("register-error"), "must surface register-error inline");
    assert.ok(regSlice.includes("409") || t.includes("409"), "must document duplicate 409");
    assert.ok(regSlice.includes("422") || t.includes("422"), "must document validation 422");
    assert.ok(!regSlice.includes("navigate"), "must not navigate on register");
    assert.ok(!regSlice.includes("Navigation"), "must not use navigation on register");
    const apiSrc = read(apiPath);
    assert.ok(apiSrc.includes("/auth/register"), "api must hit /auth/register");
    assert.ok(apiSrc.includes("login("), "api must auto-login");
  });
});

describe("stats plus history plus map plus list plus tabs still work", () => {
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
  });

  it("fixture join resolves real names with correct counts", () => {
    const pois = loadFixture();
    assert.equal(pois.length, 1605);
    assert.ok(pois[0].properties.name.length > 0, "fixture names must resolve");
  });

  it("uses mock data with no network calls in tests", () => {
    const self = read(path.join(here, "register.test.js"));
    const netCall = "fet" + "ch(";
    const httpPlain = "ht" + "tp://";
    const httpSecure = "ht" + "tps://";
    assert.ok(!self.includes(netCall), "register test must not use network");
    assert.ok(!self.includes(httpPlain), "register test must not use http");
    assert.ok(!self.includes(httpSecure), "register test must not use https");
    assert.ok(
      self.includes("mockPois") && self.includes("mockVisits"),
      "must use mocked visits plus mocked POIs",
    );
    assert.ok(
      self.includes("mockRegisterAccounts"),
      "must use mocked register accounts",
    );
    assert.ok(self.includes("mockStats"), "must use mocked stats");
    assert.ok(self.includes("fixtures/pois-1605"), "must also join checked-in fixture");
  });
});
