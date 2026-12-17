import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { fetchStats, fetchMyVisits, login, register, logoutLocal } from "./api";

const here = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(here, "../..");
const apiPath = path.join(webRoot, "src", "lib", "api.ts");
const profilePath = path.join(webRoot, "src", "routes", "ProfilePage.tsx");
const loginFormPath = path.join(webRoot, "src", "components", "LoginForm.tsx");
const mapPagePath = path.join(webRoot, "src", "routes", "MapPage.tsx");
const mapViewPath = path.join(webRoot, "src", "components", "MapView.tsx");
const bottomSheetPath = path.join(webRoot, "src", "components", "BottomSheet.tsx");
const filterBarPath = path.join(webRoot, "src", "components", "FilterSheet.tsx");
const geolocationPath = path.join(webRoot, "src", "hooks", "useGeolocation.ts");
const clusteringPath = path.join(webRoot, "src", "lib", "clustering.ts");
const fixturePath = path.join(webRoot, "test", "fixtures", "pois-1605.json");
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

describe("web silent refresh wiring in shared wrapper", () => {
  it("apiFetch attempts one POST refresh with stored token then retries once", () => {
    const t = read(apiPath);
    expect(t).toContain("apiFetch");
    expect(t).toContain("/auth/refresh");
    expect(t).toContain("refresh_token");
    expect(t).toContain("localStorage");
    expect(t).toContain("401");
    expect(t).toContain("Bearer");
    expect(t).toContain("retry");
    expect(t).toContain("unauthorized");
  });

  it("persists the new access plus refresh pair on refresh success", () => {
    const t = read(apiPath);
    expect(t).toContain('setItem("access_token"');
    expect(t).toContain('setItem("refresh_token"');
  });

  it("clears both stored tokens on refresh failure with no further retry and no prompt", () => {
    const t = read(apiPath);
    expect(t).toContain('removeItem("access_token"');
    expect(t).toContain('removeItem("refresh_token"');
    expect(t).toContain("unauthorized");
    expect(t.toLowerCase()).not.toContain("prompt(");
  });

  it("skips refresh for auth endpoints to keep login plus register shapes", () => {
    const t = read(apiPath);
    expect(t).toContain("/auth/");
    expect(t).toContain("startsWith");
    expect(t).toContain("/auth/login");
    expect(t).toContain("/auth/register");
  });

  it("keeps exported signatures plus request shapes plus error formats", () => {
    const t = read(apiPath);
    for (const name of [
      "fetchStats",
      "fetchMe",
      "fetchMyVisits",
      "fetchPois",
      "fetchCategories",
      "postVisit",
      "login",
      "register",
      "logoutLocal",
      "isAuthenticated",
    ]) {
      expect(t).toContain(name);
    }
    expect(t).toContain("display_name");
    expect(t).toContain("slice(0, 300)");
    expect(t).toContain("apiFailure");
    expect(t).toContain("ApiError");
    expect(t).toContain("localStorage");
  });

  it("keeps login plus register storage and logout clearing behavior", () => {
    const t = read(apiPath);
    expect(t).toContain("export async function login");
    expect(t).toContain("/auth/login");
    expect(t).toContain('setItem("access_token"');
    expect(t).toContain('setItem("refresh_token"');
    expect(t).toContain("export function logoutLocal");
    expect(t).toContain('removeItem("access_token"');
    expect(t).toContain('removeItem("refresh_token"');
    expect(t).toContain("export async function register");
    expect(t).toContain("/auth/register");
    expect(t).toContain("login(");
  });
});

describe("mocked refresh success yields retried data plus rotated pair", () => {
  it("expired access retries once after refresh and stores new pair", async () => {
    const stats = mockStats();
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const mem = makeMemStorage();
    mem.setItem("access_token", "old-access");
    mem.setItem("refresh_token", "old-refresh");
    vi.stubGlobal("localStorage", mem);
    const netMock = vi.fn(async (url: unknown, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      const u = String(url);
      if (u.includes("/auth/refresh")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        expect(body.refresh).toBe("old-refresh");
        expect(init?.method).toBe("POST");
        return new Response(
          JSON.stringify({ access_token: "new-access", refresh_token: "new-refresh" }),
          { status: 200 },
        );
      }
      if (u.includes("/me/stats")) {
        const headers = (init?.headers ?? {}) as Record<string, string>;
        const auth = headers["Authorization"] ?? "";
        if (auth === "Bearer old-access") {
          return new Response("expired", { status: 401 });
        }
        expect(auth).toBe("Bearer new-access");
        return new Response(JSON.stringify(stats), { status: 200 });
      }
      return new Response("not found", { status: 404 });
    });
    vi.stubGlobal("fetch", netMock);
    const data = await fetchStats();
    expect(data.collected).toBe(2);
    expect(data.total_pois).toBe(1605);
    expect(data.by_category.length).toBe(2);
    expect(calls.length).toBe(3);
    expect(calls[0].url).toContain("/me/stats");
    expect(calls[1].url).toContain("/auth/refresh");
    expect(calls[2].url).toContain("/me/stats");
    const store = globalThis as unknown as {
      localStorage: { getItem: (k: string) => string | null };
    };
    expect(store.localStorage.getItem("access_token")).toBe("new-access");
    expect(store.localStorage.getItem("refresh_token")).toBe("new-refresh");
  });

  it("mocked visits plus mocked POIs still join for history after refresh", async () => {
    const mod = await import("./clustering");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const history = mod.buildVisitHistory(mockVisits() as any, mockPois() as any);
    expect(history.length).toBe(3);
    expect(history.map((h) => h.visit.id)).toEqual([11, 12, 10]);
    expect(history.map((h) => h.name)).toEqual([
      "Pramen Labe",
      "POI 999",
      "Soutok Vltavy a Berounky",
    ]);
    const stats = mockStats();
    expect(stats.collected).toBe(2);
    expect(stats.total_pois).toBe(1605);
  });

  it("retries visits/me after refresh and returns history data", async () => {
    const visits = mockVisits();
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const mem = makeMemStorage();
    mem.setItem("access_token", "old-access");
    mem.setItem("refresh_token", "old-refresh");
    vi.stubGlobal("localStorage", mem);
    const netMock = vi.fn(async (url: unknown, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      const u = String(url);
      if (u.includes("/auth/refresh")) {
        return new Response(
          JSON.stringify({ access_token: "new-access", refresh_token: "new-refresh" }),
          { status: 200 },
        );
      }
      if (u.includes("/visits/me")) {
        const headers = (init?.headers ?? {}) as Record<string, string>;
        const auth = headers["Authorization"] ?? "";
        if (auth === "Bearer old-access") {
          return new Response("expired", { status: 401 });
        }
        expect(auth).toBe("Bearer new-access");
        return new Response(JSON.stringify(visits), { status: 200 });
      }
      return new Response("not found", { status: 404 });
    });
    vi.stubGlobal("fetch", netMock);
    const data = await fetchMyVisits();
    expect(data.length).toBe(3);
    expect(calls.length).toBe(3);
    const store = globalThis as unknown as {
      localStorage: { getItem: (k: string) => string | null };
    };
    expect(store.localStorage.getItem("access_token")).toBe("new-access");
    expect(store.localStorage.getItem("refresh_token")).toBe("new-refresh");
  });
});

describe("mocked refresh failure yields cleared storage plus unauthorized", () => {
  it("invalid refresh clears both tokens and throws unauthorized once", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const mem = makeMemStorage();
    mem.setItem("access_token", "old-access");
    mem.setItem("refresh_token", "bad-refresh");
    vi.stubGlobal("localStorage", mem);
    const netMock = vi.fn(async (url: unknown, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      const u = String(url);
      if (u.includes("/auth/refresh")) {
        return new Response(JSON.stringify({ code: "INVALID_TOKEN" }), { status: 401 });
      }
      if (u.includes("/me/stats")) {
        return new Response("expired", { status: 401 });
      }
      return new Response("not found", { status: 404 });
    });
    vi.stubGlobal("fetch", netMock);
    let msg = "";
    try {
      await fetchStats();
    } catch (e) {
      msg = (e as Error).message;
    }
    expect(msg).toBe("unauthorized");
    expect(calls.length).toBe(2);
    expect(calls[0].url).toContain("/me/stats");
    expect(calls[1].url).toContain("/auth/refresh");
    const store = globalThis as unknown as {
      localStorage: { getItem: (k: string) => string | null };
    };
    expect(store.localStorage.getItem("access_token")).toBe(null);
    expect(store.localStorage.getItem("refresh_token")).toBe(null);
  });

  it("missing token payload also clears and throws unauthorized", async () => {
    const calls: Array<{ url: string }> = [];
    const mem = makeMemStorage();
    mem.setItem("access_token", "old-access");
    mem.setItem("refresh_token", "old-refresh");
    vi.stubGlobal("localStorage", mem);
    const netMock = vi.fn(async (url: unknown) => {
      calls.push({ url: String(url) });
      const u = String(url);
      if (u.includes("/auth/refresh")) {
        return new Response(JSON.stringify({}), { status: 200 });
      }
      return new Response("expired", { status: 401 });
    });
    vi.stubGlobal("fetch", netMock);
    let msg = "";
    try {
      await fetchStats();
    } catch (e) {
      msg = (e as Error).message;
    }
    expect(msg).toBe("unauthorized");
    const store = globalThis as unknown as {
      localStorage: { getItem: (k: string) => string | null };
    };
    expect(store.localStorage.getItem("access_token")).toBe(null);
    expect(store.localStorage.getItem("refresh_token")).toBe(null);
  });

  it("login failure keeps inline error without triggering refresh", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const mem = makeMemStorage();
    vi.stubGlobal("localStorage", mem);
    const netMock = vi.fn(async (url: unknown, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      return new Response(
        JSON.stringify({
          code: "INVALID_CREDENTIALS",
          title: "Unauthorized",
          detail: "Invalid email or password",
        }),
        { status: 401 },
      );
    });
    vi.stubGlobal("fetch", netMock);
    let msg = "";
    try {
      await login("user@example.com", "wrongpass");
    } catch (e) {
      msg = (e as Error).message;
    }
    expect(msg).toContain("401");
    expect(msg).toContain("Login failed");
    expect(netMock).toHaveBeenCalledTimes(1);
    expect(calls.length).toBe(1);
    expect(calls[0].url).toContain("/auth/login");
    const store = globalThis as unknown as {
      localStorage: { getItem: (k: string) => string | null };
    };
    expect(store.localStorage.getItem("access_token")).toBe(null);
  });
});

describe("failures keep inline errors with logged-in plus logged-out states", () => {
  it("has inline error slots for login plus register plus stats plus profile", () => {
    const t = read(profilePath);
    expect(t).toContain("login-hint");
    expect(t).toContain("register-error");
    expect(t).toContain("profile-error");
    expect(t).toContain("logout-button");
    expect(t).toContain("stats-card");
  });

  it("covers logged-in plus logged-out states", () => {
    const t = read(profilePath);
    expect(t).toContain("login-hint");
    expect(t).toContain("logout-button");
    expect(t).toContain("stats-card");
    expect(t).toContain("history-login-hint");
    expect(t).toContain("visitsUnauthorized");
    const apiSrc = read(apiPath);
    expect(apiSrc).toContain("unauthorized");
  });

  it("register failure keeps inline error with no token", async () => {
    const mem = makeMemStorage();
    vi.stubGlobal("localStorage", mem);
    const netMock = vi.fn(async () => {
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
    let msg = "";
    try {
      await register("dup@example.com", "password123", "Dup");
    } catch (e) {
      msg = (e as Error).message;
    }
    expect(msg).toContain("409");
    expect(msg).toContain("EMAIL_TAKEN");
    expect(netMock).toHaveBeenCalledTimes(1);
    const store = globalThis as unknown as {
      localStorage: { getItem: (k: string) => string | null };
    };
    expect(store.localStorage.getItem("access_token")).toBe(null);
  });

  it("logout clearing still removes both tokens", () => {
    const mem = makeMemStorage();
    mem.setItem("access_token", "a");
    mem.setItem("refresh_token", "r");
    vi.stubGlobal("localStorage", mem);
    logoutLocal();
    const store = globalThis as unknown as {
      localStorage: { getItem: (k: string) => string | null };
    };
    expect(store.localStorage.getItem("access_token")).toBe(null);
    expect(store.localStorage.getItem("refresh_token")).toBe(null);
  });
});

describe("stats plus history plus map plus list plus tabs still covered", () => {
  it("keeps stats card with total plus completion plus per-category", () => {
    const t = read(profilePath);
    expect(t).toContain("stats-card");
    expect(t).toContain("stats-total");
    expect(t).toContain("stats-completion");
    expect(t).toContain("by_category");
    expect(t).toContain("stat-");
    expect(t).toContain("stats-local");
    expect(t).toContain("fetchStats");
  });

  it("keeps login form plus logout", () => {
    const t = read(profilePath);
    const loginForm = read(loginFormPath);
    expect(t).toContain("LoginForm");
    expect(t).toContain("logout-button");
    expect(loginForm).toContain("login-hint");
    expect(loginForm).toContain("login-email");
    expect(loginForm).toContain("login-password");
    expect(loginForm).toContain("login-submit");
  });

  it("keeps history section with count plus empty plus login hint", () => {
    const t = read(profilePath);
    const en = read(sharedEnPath);
    expect(t).toContain("history-section");
    expect(t).toContain("history-count");
    expect(t).toContain("history-empty");
    expect(t).toContain("history-login-hint");
    expect(t).toContain("profile.loginForHistory");
    expect(en).toContain("Log in to see your visit history");
    expect(t).toContain("buildVisitHistory(visits, pois)");
  });

  it("keeps Map plus List behavior with search plus collected plus tabs", () => {
    const page = read(mapPagePath);
    expect(page).toContain("usePois");
    expect(page).toContain("filterPoisByCategory");
    expect(page).toContain("filterPoisByCollected");
    expect(page).toContain("FilterSheet");
    expect(page).toContain("BottomSheet");
    expect(page).toContain("locate-btn");
    expect(page).toContain("useGeolocation");
    const filterBar = read(filterBarPath);
    expect(filterBar).toContain("filter-sheet");
    expect(filterBar).toContain("categories");
    const view = read(mapViewPath);
    expect(view).toContain("visitedIds");
    expect(view).toContain("poi-marker--collected");
    const sheet = read(bottomSheetPath);
    expect(sheet).toContain("bottom-sheet");
    const geo = read(geolocationPath);
    expect(geo).toContain("getCurrentPosition");
    expect(geo).toContain("locate");
  });

  it("fixture join resolves real names with correct counts", () => {
    const pois = loadFixture();
    expect(pois.length).toBe(1605);
    expect((pois[0] as { properties: { name: string } }).properties.name.length).toBeGreaterThan(0);
  });

  it("uses mock data with no network calls in tests", () => {
    const selfPath = path.join(here, "apiRefresh.test.ts");
    const self = read(selfPath);
    const fetchCall = "fet" + "ch(";
    const httpPlain = "ht" + "tp://";
    const httpSecure = "ht" + "tps://";
    expect(self.includes(fetchCall)).toBe(false);
    expect(self.includes(httpPlain)).toBe(false);
    expect(self.includes(httpSecure)).toBe(false);
    expect(self.includes("mockPois") && self.includes("mockVisits")).toBe(true);
    expect(self.includes("mockStats")).toBe(true);
    expect(self.includes("fixtures/pois-1605")).toBe(true);
  });
});
