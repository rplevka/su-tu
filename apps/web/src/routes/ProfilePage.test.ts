import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { buildVisitHistory } from "../lib/clustering";
import { register, deleteVisit } from "../lib/api";

const here = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(here, "../..");
const fixturePath = path.join(webRoot, "test", "fixtures", "pois-1605.json");
const profilePath = path.join(webRoot, "src", "routes", "ProfilePage.tsx");
const apiPath = path.join(webRoot, "src", "lib", "api.ts");
const clusteringPath = path.join(webRoot, "src", "lib", "clustering.ts");
const mapPagePath = path.join(webRoot, "src", "routes", "MapPage.tsx");
const mapViewPath = path.join(webRoot, "src", "components", "MapView.tsx");
const bottomSheetPath = path.join(webRoot, "src", "components", "BottomSheet.tsx");
const filterBarPath = path.join(webRoot, "src", "components", "FilterBar.tsx");
const geolocationPath = path.join(webRoot, "src", "hooks", "useGeolocation.ts");
const sharedEnPath = path.join(webRoot, "..", "..", "packages", "shared", "src", "i18n", "en.ts");

function read(p: string): string {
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

beforeEach(() => {
  vi.unstubAllGlobals();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("visit history join from mocked visits plus mocked POIs", () => {
  it("helper exists as pure in-memory join", () => {
    expect(fs.existsSync(clusteringPath)).toBe(true);
    expect(typeof buildVisitHistory).toBe("function");
  });

  it("mocked visits joined with mocked POIs yield correct order plus names plus counts", () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const pois = mockPois() as any;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const visits = mockVisits() as any;
    const history = buildVisitHistory(visits, pois);
    expect(history.length).toBe(3);
    expect(history.map((h) => h.visit.id)).toEqual([11, 12, 10]);
    expect(history.map((h) => h.name)).toEqual([
      "Pramen Labe",
      "POI 999",
      "Soutok Vltavy a Berounky",
    ]);
    expect(history.map((h) => h.poiId)).toEqual([2, 999, 1]);
    expect(history[0].visitedAt).toBe("2024-06-05T12:00:00.000Z");
    expect(history[1].visitedAt).toBe("2024-03-20T08:00:00.000Z");
    expect(history[2].visitedAt).toBe("2024-01-10T10:00:00.000Z");
  });

  it("shows distance when present and null otherwise", () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const history = buildVisitHistory(mockVisits() as any, mockPois() as any);
    const byId = new Map(history.map((h) => [h.visit.id, h]));
    expect(byId.get(10)?.distanceM).toBe(12.3);
    expect(byId.get(11)?.distanceM).toBe(null);
    expect(byId.get(12)?.distanceM).toBe(45.6);
  });

  it("falls back to POI id label when POI is not loaded", () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const pois = mockPois().slice(0, 1) as any;
    const visits = [{ id: 20, poi_id: 777, visited_at: "2024-05-01T00:00:00.000Z" }];
    const history = buildVisitHistory(visits, pois);
    expect(history.length).toBe(1);
    expect(history[0].name).toBe("POI 777");
    expect(history[0].name.includes("777")).toBe(true);
  });

  it("orders missing dates last without mutating inputs", () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const pois = mockPois() as any;
    const visits = [
      { id: 30, poi_id: 1 },
      { id: 31, poi_id: 2, visited_at: "2024-04-01T00:00:00.000Z" },
      { id: 32, poi_id: 3, visited_at: null },
    ];
    const beforeVisits = JSON.stringify(visits);
    const beforePois = JSON.stringify(pois);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const history = buildVisitHistory(visits as any, pois);
    expect(history.length).toBe(3);
    expect(history[0].visit.id).toBe(31);
    expect(history.slice(1).map((h) => h.visit.id).sort()).toEqual([30, 32]);
    expect(JSON.stringify(visits)).toBe(beforeVisits);
    expect(JSON.stringify(pois)).toBe(beforePois);
  });

  it("empty visits stay empty", () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(buildVisitHistory([], mockPois() as any)).toEqual([]);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(buildVisitHistory(null as any, mockPois() as any)).toEqual([]);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(buildVisitHistory(undefined as any, mockPois() as any)).toEqual([]);
  });

  it("fixture join resolves real names with correct counts", () => {
    const pois = loadFixture();
    expect(pois.length).toBe(1605);
    const first = pois[0];
    const second = pois[1];
    const visits = [
      { id: 100, poi_id: first.properties.id, visited_at: "2024-02-01T00:00:00.000Z", distance_m: 8 },
      { id: 101, poi_id: second.properties.id, visited_at: "2024-07-01T00:00:00.000Z", distance_m: null },
    ];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const history = buildVisitHistory(visits as any, pois as any);
    expect(history.length).toBe(2);
    expect(history[0].visit.id).toBe(101);
    expect(history[0].name).toBe(String(second.properties.name));
    expect(history[1].visit.id).toBe(100);
    expect(history[1].name).toBe(String(first.properties.name));
  });
});

describe("profile history section below stats card", () => {
  it("has history section with visible count plus empty state plus login hint", () => {
    const t = read(profilePath);
    const en = read(sharedEnPath);
    expect(t.includes("history-section")).toBe(true);
    expect(t.includes("history-count")).toBe(true);
    expect(t.includes("collected")).toBe(true);
    expect(t.includes("history-empty")).toBe(true);
    expect(t.includes("profile.historyEmpty")).toBe(true);
    expect(en.includes("No visits yet")).toBe(true);
    expect(t.includes("history-login-hint")).toBe(true);
    expect(t.includes("profile.loginForHistory")).toBe(true);
    expect(en.includes("Log in to see your visit history")).toBe(true);
    expect(t.includes("profile.history")).toBe(true);
    expect(en.includes("Visit history")).toBe(true);
  });

  it("history section sits below the stats card", () => {
    const t = read(profilePath);
    const statsIdx = t.indexOf("stats-card");
    const historyIdx = t.lastIndexOf("history-section");
    expect(statsIdx >= 0).toBe(true);
    expect(historyIdx >= 0).toBe(true);
    expect(historyIdx > statsIdx).toBe(true);
    expect(t.includes("profile-page")).toBe(true);
    expect(t.lastIndexOf("history-section") > t.indexOf("profile-page")).toBe(true);
  });

  it("joins already fetched visits with no extra request", () => {
    const t = read(profilePath);
    expect(t.includes("buildVisitHistory")).toBe(true);
    expect(t.includes("visitHistory")).toBe(true);
    expect(t.includes("no extra network request to render history")).toBe(true);
    expect(t.includes("newest-first")).toBe(true);
    expect(t.includes("useVisits")).toBe(true);
    expect(t.includes("fetchMyVisits")).toBe(true);
    expect(t.includes("buildVisitHistory(visits)")).toBe(true);
    expect(t.includes("fetchPoiById")).toBe(false);
    const idx = t.indexOf("visitHistory");
    const slice = t.slice(idx, idx + 900);
    const fetchCall = "fet" + "ch(";
    expect(slice.includes(fetchCall)).toBe(false);
  });

  it("shows name plus visited date plus distance when present per row", () => {
    const t = read(profilePath);
    const en = read(sharedEnPath);
    expect(t.includes("history-row-")).toBe(true);
    expect(t.includes("entry.name")).toBe(true);
    expect(t.includes("profile.visited")).toBe(true);
    expect(en.includes("Visited")).toBe(true);
    expect(t.includes("visitedAt")).toBe(true);
    expect(t.includes("distanceM")).toBe(true);
    expect(t.includes("map.mAway")).toBe(true);
  });

  it("resolves names from the payload with POI id fallback", () => {
    const c = read(clusteringPath);
    expect(c.includes("buildVisitHistory")).toBe(true);
    const poiFallback = "POI " + "${";
    expect(c.includes(poiFallback)).toBe(true);
    const t = read(profilePath);
    expect(t.includes("buildVisitHistory(visits)")).toBe(true);
  });

  it("resolves history names from visits without a full POI load", () => {
    const t = read(profilePath);
    expect(t.includes("usePois")).toBe(false);
    expect(t.includes("fetchAllPois")).toBe(false);
    expect(t.includes("buildVisitHistory(visits)")).toBe(true);
    expect(t.includes("poi_name")).toBe(true);
    expect(t.includes("total_pois")).toBe(true);
    expect(t.includes('["pois"]')).toBe(true);
  });

  it("tolerates logged-out state via visitsUnauthorized", () => {
    const t = read(profilePath);
    expect(t.includes("visitsUnauthorized")).toBe(true);
    const hIdx = t.lastIndexOf("history-section");
    const hSlice = t.slice(hIdx, hIdx + 2000);
    expect(hSlice.includes("visitsUnauthorized")).toBe(true);
    expect(hSlice.includes("history-login-hint")).toBe(true);
  });
});

describe("register api client with mocked net plus mock data", () => {
  it("api client posts to register endpoint with display name and auto-login", () => {
    const src = read(apiPath);
    expect(src).toContain("/auth/register");
    expect(src).toContain("display_name");
    expect(src).toContain("register(");
    expect(src).toContain("/auth/login");
    expect(src).toContain("login(");
  });

  it("mocked register success posts email plus password plus display name then auto-logins and stores tokens", async () => {
    const accounts = mockRegisterAccounts();
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const netMock = vi.fn(async (url: unknown, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      const u = String(url);
      if (u.includes("/auth/register")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        expect(body.email).toBe(accounts.fresh);
        expect(body.password).toBe("password123");
        expect(body.display_name).toBe("New User");
        expect(init?.method).toBe("POST");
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
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        expect(body.email).toBe(accounts.fresh);
        expect(body.password).toBe("password123");
        return new Response(
          JSON.stringify({ access_token: "mock-access-123", refresh_token: "mock-refresh-123" }),
          { status: 200 },
        );
      }
      return new Response("not found", { status: 404 });
    });
    vi.stubGlobal("fetch", netMock);
    vi.stubGlobal("localStorage", makeMemStorage());
    const data = await register(accounts.fresh, "password123", "New User");
    expect(data.email).toBe(accounts.fresh);
    expect(data.display_name).toBe("New User");
    expect(calls.length).toBe(2);
    expect(calls[0].url).toContain("/auth/register");
    expect(calls[1].url).toContain("/auth/login");
    expect(netMock).toHaveBeenCalledTimes(2);
    const store = globalThis as unknown as {
      localStorage: { getItem: (k: string) => string | null };
    };
    expect(store.localStorage.getItem("access_token")).toBe("mock-access-123");
    expect(store.localStorage.getItem("refresh_token")).toBe("mock-refresh-123");
  });

  it("mocked duplicate email yields 409 inline error with no token and no auto-login", async () => {
    const accounts = mockRegisterAccounts();
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const netMock = vi.fn(async (url: unknown, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      return new Response(
        JSON.stringify({
          code: "EMAIL_TAKEN",
          title: "Conflict",
          detail: "Email already registered",
        }),
        { status: 409 },
      );
    });
    vi.stubGlobal("fetch", netMock);
    vi.stubGlobal("localStorage", makeMemStorage());
    let msg = "";
    try {
      await register(accounts.dup, "password123", "Dup User");
    } catch (e) {
      msg = (e as Error).message;
    }
    expect(msg.length).toBeGreaterThan(0);
    expect(msg).toContain("409");
    expect(msg).toContain("EMAIL_TAKEN");
    expect(netMock).toHaveBeenCalledTimes(1);
    expect(calls.length).toBe(1);
    expect(calls[0].url).toContain("/auth/register");
    const store = globalThis as unknown as {
      localStorage: { getItem: (k: string) => string | null };
    };
    expect(store.localStorage.getItem("access_token")).toBe(null);
  });

  it("mocked invalid inputs yield 422 inline error with no token and no auto-login", async () => {
    const accounts = mockRegisterAccounts();
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const netMock = vi.fn(async (url: unknown, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      const u = String(url);
      expect(u).toContain("/auth/register");
      return new Response(
        JSON.stringify({
          code: "VALIDATION_ERROR",
          title: "Unprocessable",
          detail: "invalid email format",
        }),
        { status: 422 },
      );
    });
    vi.stubGlobal("fetch", netMock);
    vi.stubGlobal("localStorage", makeMemStorage());
    let msg = "";
    try {
      await register(accounts.bad, "short", "");
    } catch (e) {
      msg = (e as Error).message;
    }
    expect(msg).toContain("422");
    expect(msg).toContain("VALIDATION_ERROR");
    expect(netMock).toHaveBeenCalledTimes(1);
    expect(calls.length).toBe(1);
    const store = globalThis as unknown as {
      localStorage: { getItem: (k: string) => string | null };
    };
    expect(store.localStorage.getItem("access_token")).toBe(null);
  });
});

describe("register form alongside login in logged-out state", () => {
  it("has register form with email plus password plus display-name inputs and submit", () => {
    const t = read(profilePath);
    expect(t.includes("register-email")).toBe(true);
    expect(t.includes("register-password")).toBe(true);
    expect(t.includes("register-displayname")).toBe(true);
    expect(t.includes("register-submit")).toBe(true);
    expect(t.includes("RegisterForm")).toBe(true);
    expect(t.includes("register-form")).toBe(true);
    expect(t.includes("register-hint")).toBe(true);
    expect(t.includes("register-error")).toBe(true);
    expect(t.includes("Create account") || t.includes("Register")).toBe(true);
  });

  it("covers display-name variants for email plus password plus display name", () => {
    const t = read(profilePath);
    expect(t.includes("display_name") || t.includes("displayName")).toBe(true);
    expect(t.includes("display-name") || t.includes("display name")).toBe(true);
  });

  it("replaces register placeholder text", () => {
    const t = read(profilePath);
    expect(t.includes("Register is not yet in UI")).toBe(false);
  });

  it("visible when logged out next to login form", () => {
    const t = read(profilePath);
    expect(t.includes("LoginForm")).toBe(true);
    expect(t.includes("RegisterForm")).toBe(true);
    expect(t.includes("<LoginForm")).toBe(true);
    expect(t.includes("<RegisterForm")).toBe(true);
    const loggedOutIdx = t.indexOf("if (!authed)");
    expect(loggedOutIdx).toBeGreaterThan(-1);
    const loggedOutSlice = t.slice(loggedOutIdx, loggedOutIdx + 2000);
    expect(loggedOutSlice.includes("LoginForm")).toBe(true);
    expect(loggedOutSlice.includes("RegisterForm")).toBe(true);
  });

  it("hides both forms when logged in, keeping logged-in states", () => {
    const t = read(profilePath);
    const loggedOutIdx = t.indexOf("if (!authed)");
    const loggedInSlice = t.slice(loggedOutIdx + 2000);
    expect(loggedInSlice.includes("<LoginForm")).toBe(false);
    expect(loggedInSlice.includes("<RegisterForm")).toBe(false);
    expect(loggedInSlice.includes("stats-card")).toBe(true);
    expect(loggedInSlice.includes("history-section")).toBe(true);
    expect(t.includes("logout-button")).toBe(true);
  });

  it("register posts display name then auto-logins and refreshes queries with inline error and no nav on failure", () => {
    const t = read(profilePath);
    expect(t.includes("register")).toBe(true);
    expect(t.includes("invalidateQueries")).toBe(true);
    expect(t.includes("register-error")).toBe(true);
    expect(t.includes("setErr")).toBe(true);
    const regIdx = t.indexOf("RegisterForm");
    const regSlice = t.slice(regIdx, regIdx + 3000);
    expect(regSlice.includes("register(")).toBe(true);
    expect(regSlice.includes("onSuccess")).toBe(true);
    expect(regSlice.includes("setErr")).toBe(true);
    const apiSrc = read(apiPath);
    expect(apiSrc.includes("/auth/register")).toBe(true);
    expect(apiSrc.includes("login(")).toBe(true);
  });
});

describe("stats plus login plus share plus export plus delete plus map still work", () => {
  it("keeps stats card with total plus completion plus per-category", () => {
    const t = read(profilePath);
    expect(t.includes("stats-card")).toBe(true);
    expect(t.includes("stats-total")).toBe(true);
    expect(t.includes("stats-completion")).toBe(true);
    expect(t.includes("by_category")).toBe(true);
    expect(t.includes("stat-")).toBe(true);
    expect(t.includes("stats-local")).toBe(true);
    expect(t.includes("fetchStats")).toBe(true);
  });

  it("keeps login form plus logout", () => {
    const t = read(profilePath);
    expect(t.includes("login-hint")).toBe(true);
    expect(t.includes("login-email")).toBe(true);
    expect(t.includes("login-password")).toBe(true);
    expect(t.includes("login-submit")).toBe(true);
    expect(t.includes("logout-button")).toBe(true);
  });

  it("keeps share plus export plus delete", () => {
    const t = read(profilePath);
    expect(t.includes("share-map")).toBe(true);
    expect(t.includes("share-stats")).toBe(true);
    expect(t.includes("export-btn")).toBe(true);
    expect(t.includes("delete-account")).toBe(true);
  });

  it("keeps Map navigation with current filter behavior", () => {
    const t = read(profilePath);
    const en = read(sharedEnPath);
    expect(t.includes("nav.backToMap")).toBe(true);
    expect(en.includes("Back to map")).toBe(true);
    expect(t.includes("/?poi=")).toBe(true);
    const page = read(mapPagePath);
    expect(page.includes("useMapPois")).toBe(true);
    expect(page.includes("usePoiSearch")).toBe(true);
    expect(page.includes("usePoiList")).toBe(true);
    expect(page.includes("FilterBar")).toBe(true);
    expect(page.includes("BottomSheet")).toBe(true);
    expect(page.includes("locate-btn")).toBe(true);
    expect(page.includes("useGeolocation")).toBe(true);
    const filterBar = read(filterBarPath);
    expect(filterBar.includes("chip-soutok")).toBe(true);
    expect(filterBar.includes("chip-pramen")).toBe(true);
    const view = read(mapViewPath);
    expect(view.includes("visitedIds")).toBe(true);
    expect(view.includes("poi-marker--collected")).toBe(true);
    const sheet = read(bottomSheetPath);
    expect(sheet.includes("bottom-sheet")).toBe(true);
    const geo = read(geolocationPath);
    expect(geo.includes("getCurrentPosition")).toBe(true);
    expect(geo.includes("locate")).toBe(true);
  });

  it("uses mock data with no network calls in tests", () => {
    const self = read(path.join(here, "ProfilePage.test.ts"));
    const fetchCall = "fet" + "ch(";
    const httpPlain = "ht" + "tp://";
    const httpSecure = "ht" + "tps://";
    expect(self.includes(fetchCall)).toBe(false);
    expect(self.includes(httpPlain)).toBe(false);
    expect(self.includes(httpSecure)).toBe(false);
    expect(self.includes("mockPois") && self.includes("mockVisits")).toBe(true);
    expect(self.includes("fixtures/pois-1605")).toBe(true);
  });
});

describe("undo visit api client with mocked net plus mock data", () => {
  it("api client exposes deleteVisit sending DELETE to visits id with bearer token", () => {
    const src = read(apiPath);
    expect(src).toContain("deleteVisit");
    expect(src).toContain("/visits/");
    expect(src).toContain("DELETE");
    expect(src).toContain("Authorization");
    expect(typeof deleteVisit).toBe("function");
    expect(deleteVisit.toString()).toContain("/visits/");
    expect(deleteVisit.toString()).toContain("DELETE");
  });

  it("mocked successful undo returns deleted id and removes row plus refreshes stats", async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const pois = mockPois() as any;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const visits = mockVisits() as any;
    const before = buildVisitHistory(visits, pois);
    expect(before.length).toBe(3);
    expect(before.map((h) => h.visit.id)).toContain(11);
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const store = makeMemStorage();
    store.setItem("access_token", "mock-access-123");
    vi.stubGlobal("localStorage", store);
    const netMock = vi.fn(async (url: unknown, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      const u = String(url);
      const method = String(init?.method ?? "GET").toUpperCase();
      if (u.includes("/visits/11") && method === "DELETE") {
        const headers = (init?.headers ?? {}) as Record<string, string>;
        const auth = headers["Authorization"] ?? headers["authorization"] ?? "";
        expect(auth).toContain("Bearer");
        expect(auth).toContain("mock-access-123");
        return new Response(JSON.stringify({ id: 11, deleted_id: 11 }), { status: 200 });
      }
      return new Response("not found", { status: 404 });
    });
    vi.stubGlobal("fetch", netMock);
    const deleted = await deleteVisit(11);
    expect(deleted).toBe(11);
    expect(calls.length).toBe(1);
    expect(calls[0].url).toContain("/visits/11");
    expect(calls[0].init?.method).toBe("DELETE");
    const remaining = (visits as Array<{ id: number }>).filter((v) => v.id !== deleted);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const after = buildVisitHistory(remaining as any, pois);
    expect(after.length).toBe(2);
    expect(after.map((h) => h.visit.id)).not.toContain(11);
    expect(after.map((h) => h.visit.id).sort()).toEqual([10, 12]);
    const t = read(profilePath);
    expect(t).toContain("deleteVisit");
    expect(t).toContain("Undo");
    expect(t).toContain("confirm");
    expect(t).toContain("invalidateQueries");
    expect(t).toContain("visits");
    expect(t).toContain("stats");
  });

  it("mocked forbidden plus expired plus not-found keeps row and shows error text", async () => {
    const cases = [
      { status: 403, code: "FORBIDDEN" },
      { status: 404, code: "NOT_FOUND" },
      { status: 410, code: "EXPIRED" },
    ];
    for (const c of cases) {
      const store = makeMemStorage();
      store.setItem("access_token", "mock-access-123");
      vi.stubGlobal("localStorage", store);
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => new Response(JSON.stringify({ code: c.code, detail: "denied for test" }), { status: c.status })),
      );
      let msg = "";
      try {
        await deleteVisit(11);
      } catch (e) {
        msg = (e as Error).message;
      }
      expect(msg).toContain(String(c.status));
      expect(msg.length).toBeGreaterThan(0);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const history = buildVisitHistory(mockVisits() as any, mockPois() as any);
      expect(history.length).toBe(3);
      expect(history.map((h) => h.visit.id)).toContain(11);
    }
    const t = read(profilePath);
    expect(t).toContain("Undo");
    expect(t).toContain("deleteVisit");
    expect(t).toContain("undo-error");
    expect(t).toContain("history-list");
    expect(t).toContain("history-row-");
  });
});

describe("undo button in profile history rows", () => {
  it("has Undo button per row with confirm plus invalidates visits and stats on success", () => {
    const t = read(profilePath);
    expect(t).toContain("Undo");
    expect(t).toContain("deleteVisit");
    expect(t).toContain("confirm");
    expect(t).toContain("invalidateQueries");
    expect(t).toContain("visits");
    expect(t).toContain("stats");
    expect(t).toContain("undo-");
  });

  it("shows inline row-level error without clearing list and keeps login plus stats plus history", () => {
    const t = read(profilePath);
    expect(t).toContain("undo-error");
    expect(t).toContain("history-list");
    expect(t).toContain("history-row-");
    expect(t).toContain("login-hint");
    expect(t).toContain("register-form");
    expect(t).toContain("stats-card");
    expect(t).toContain("history-section");
    expect(t).toContain("history-count");
    expect(t).toContain("history-empty");
  });
});

describe("profile points card", () => {
  it("shows total points plus rank plus poi count plus first finds before stats", () => {
    const t = read(profilePath);
    expect(t).toContain("profile-points-card");
    expect(t).toContain("profile-points");
    expect(t).toContain("profile-rank");
    expect(t).toContain("profile-poi-count");
    expect(t).toContain("profile-first-finds");
    expect(t).toContain("profile.points");
    expect(t).toContain("profile.rank");
    expect(t).toContain("profile.poiCount");
    expect(t).toContain("profile.firstFinds");
    expect(t.indexOf("profile-points-card")).toBeLessThan(t.indexOf("stats-card"));
  });

  it("loads the points card with fetchMyLeaderboard via useQuery", () => {
    const t = read(profilePath);
    expect(t).toContain("fetchMyLeaderboard");
    expect(t).toContain("useQuery");
    expect(t).toContain("pointsQ");
    expect(t).toContain("leaderboard");
    expect(t).toContain('"me"');
  });

  it("shows unranked label when the user has no rank yet", () => {
    const t = read(profilePath);
    const en = read(sharedEnPath);
    expect(t).toContain("profile.unranked");
    expect(en).toContain("Unranked");
  });

  it("links the rules page from the points card beside the leaderboard link", () => {
    const t = read(profilePath);
    expect(t).toContain('to="/rules"');
    expect(t).toContain("nav.rules");
    const card = t.slice(
      t.indexOf("profile-points-card"),
      t.indexOf("stats-card"),
    );
    expect(card).toContain('to="/leaderboard"');
    expect(card).toContain('to="/rules"');
  });
});
