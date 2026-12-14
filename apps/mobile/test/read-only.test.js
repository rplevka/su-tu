import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const apiPath = path.join(root, "src", "lib", "api.ts");
const mapPath = path.join(root, "src", "screens", "MapScreen.tsx");
const locPath = path.join(root, "src", "hooks", "useLocation.ts");
const appPath = path.join(root, "src", "App.tsx");
const sharedEnPath = path.join(root, "..", "..", "packages", "shared", "src", "i18n", "en.ts");
const sharedCsPath = path.join(root, "..", "..", "packages", "shared", "src", "i18n", "cs.ts");

function read(p) {
  return fs.readFileSync(p, "utf-8");
}

describe("mobile read-only parity files exist", () => {
  it("all required files exist", () => {
    for (const p of [apiPath, mapPath, locPath, appPath]) {
      assert.ok(fs.existsSync(p), `missing ${p}`);
    }
  });

  it("added lines contain no em dash", () => {
    for (const p of [apiPath, mapPath, locPath, appPath]) {
      const text = read(p);
      assert.ok(!text.includes("\u2014"), `${p} contains em dash`);
    }
    const testSelf = read(path.join(here, "read-only.test.js"));
    assert.ok(!testSelf.includes("\u2014"), "test contains em dash");
  });
});

describe("api.ts read paths plus postVisit", () => {
  it("exports fetchPois, fetchCategories, fetchMyVisits", () => {
    const t = read(apiPath);
    assert.ok(t.includes("fetchPois"), "missing fetchPois");
    assert.ok(t.includes("fetchCategories"), "missing fetchCategories");
    assert.ok(t.includes("fetchMyVisits"), "missing fetchMyVisits");
  });

  it("uses SecureStore bearer and /api/v1", () => {
    const t = read(apiPath);
    assert.ok(t.includes("expo-secure-store"), "missing SecureStore import");
    assert.ok(t.includes("getItemAsync"), "missing getItemAsync");
    assert.ok(t.includes("access_token"), "missing access_token key");
    assert.ok(t.includes("Bearer"), "missing Bearer header");
    assert.ok(t.includes("/api/v1") || t.includes("api/v1"), "missing /api/v1 base");
  });

  it("exports postVisit with SecureStore bearer and typed success", () => {
    const t = read(apiPath);
    assert.ok(t.includes("postVisit"), "missing postVisit");
    assert.ok(t.includes("POST /visits"), "missing POST /visits comment");
    assert.ok(t.includes("/visits"), "missing /visits path");
    assert.ok(t.includes("VisitSuccess"), "missing VisitSuccess type");
    assert.ok(t.includes("PostVisitInput"), "missing PostVisitInput type");
    assert.ok(t.includes("was_already_collected"), "missing idempotent flag");
    assert.ok(t.includes("VisitApiError"), "missing VisitApiError");
    assert.ok(t.includes("newClientUuid"), "missing client uuid helper");
    assert.ok(t.includes("X-Request-ID"), "missing request id header");
  });

  it("postVisit sends auth via shared apiFetch, no localStorage", () => {
    const t = read(apiPath);
    assert.ok(t.includes("apiFetch"), "missing shared apiFetch");
    assert.ok(t.includes("method"), "missing method POST wiring");
    assert.ok(t.includes('"POST"') || t.includes("'POST'"), "missing POST method");
    assert.ok(!t.includes("localStorage"), "mobile must use SecureStore, not localStorage");
  });

  it("typed GeoJSON and bbox guard", () => {
    const t = read(apiPath);
    assert.ok(t.includes("PoiFeature"), "missing typed GeoJSON");
    assert.ok(t.includes("FeatureCollection"), "missing FeatureCollection");
    assert.ok(t.includes("isBboxUsable"), "missing isBboxUsable");
  });

  it("exports fetchStats with typed stats via SecureStore bearer", () => {
    const t = read(apiPath);
    assert.ok(t.includes("fetchStats"), "missing fetchStats");
    assert.ok(t.includes("/me/stats"), "missing /me/stats path");
    assert.ok(t.includes("StatsResponse"), "missing StatsResponse type");
    assert.ok(t.includes("StatsByCategory"), "missing StatsByCategory type");
    assert.ok(t.includes("by_category"), "missing by_category field");
    assert.ok(t.includes("completion_pct"), "missing completion_pct field");
    assert.ok(t.includes("collected"), "missing collected field");
    assert.ok(t.includes("total_pois"), "missing total_pois field");
  });

  it("fetchStats uses shared apiFetch and handles 401 as unauthorized", () => {
    const t = read(apiPath);
    const idx = t.indexOf("fetchStats");
    assert.ok(idx >= 0, "missing fetchStats");
    const slice = t.slice(idx, idx + 900);
    assert.ok(slice.includes("apiFetch"), "fetchStats must use shared apiFetch for SecureStore bearer");
    assert.ok(slice.includes("401"), "fetchStats must handle 401");
    assert.ok(slice.includes("unauthorized"), "fetchStats must throw unauthorized on 401");
    assert.ok(!t.includes("localStorage"), "mobile must use SecureStore, not localStorage");
  });
});

describe("useLocation hook", () => {
  it("uses foreground permission with rationale and accuracy", () => {
    const t = read(locPath);
    assert.ok(
      t.includes("requestForegroundPermissionsAsync"),
      "missing foreground permission request",
    );
    assert.ok(t.includes("accuracy"), "missing accuracy exposure");
    assert.ok(t.includes("locate"), "missing locate function");
    assert.ok(t.includes("clear"), "missing clear function");
  });

  it("exposes position with lat lon accuracy timestamp", () => {
    const t = read(locPath);
    assert.ok(t.includes("lat"), "missing lat");
    assert.ok(t.includes("lon"), "missing lon");
    assert.ok(t.includes("timestamp"), "missing timestamp");
  });
});

describe("MapScreen", () => {
  it("uses a Leaflet WebView map with plain markers", () => {
    const t = read(mapPath);
    assert.ok(t.includes("react-native-webview"), "missing react-native-webview");
    assert.ok(t.includes("leafletHtml"), "missing Leaflet map html");
    assert.ok(t.includes("onLoadEnd"), "must mark the map ready when the page loads");
    assert.ok(t.includes("leafletUpdateScript"), "missing Leaflet marker updates");
    assert.ok(t.includes("bboxFromRegion"), "missing bboxFromRegion");
    assert.ok(t.includes("onRegionChange"), "missing region to bbox wiring");
  });

  it("has category filter chips and collected dimming", () => {
    const t = read(mapPath);
    assert.ok(t.includes("activeCategory") || t.includes("category"), "missing category filter");
    assert.ok(t.includes("visitedIds"), "missing visitedIds set");
    assert.ok(t.includes("opacity"), "missing collected dimming via opacity");
  });

  it("detail shows name distance collected coords plus Collect button", () => {
    const t = read(mapPath);
    const en = read(sharedEnPath);
    assert.ok(t.includes("distance") || t.includes("away"), "missing distance display");
    assert.ok(t.includes("collected"), "missing collected state");
    assert.ok(t.includes("toFixed(5)"), "missing coords display");
    assert.ok(t.includes("postVisit"), "MapScreen must call postVisit");
    assert.ok(t.includes("collect-button"), "missing Collect button testID");
    assert.ok(t.includes("detail.collect"), "Collect button must use detail.collect i18n key");
    assert.ok(en.includes("Collect"), "en dict must keep Collect label");
  });

  it("Collect is gated on location fix with hint text", () => {
    const t = read(mapPath);
    const en = read(sharedEnPath);
    const cs = read(sharedCsPath);
    assert.ok(t.includes("userLocation"), "missing location gating");
    assert.ok(t.includes("disabled"), "Collect must support disabled state");
    assert.ok(t.includes("collect-hint"), "missing hint testID");
    assert.ok(
      t.includes("detail.locateToEnable"),
      "hint must use detail.locateToEnable i18n key",
    );
    assert.ok(
      en.includes("Locate yourself to enable Collect"),
      "en dict must keep disabled hint text",
    );
    assert.ok(cs.includes("Najdete se"), "cs dict must translate disabled hint");
  });

  it("maps server errors TOO_FAR BAD_ACCURACY STALE_FIX", () => {
    const t = read(mapPath);
    assert.ok(t.includes("TOO_FAR"), "missing TOO_FAR mapping");
    assert.ok(t.includes("BAD_ACCURACY"), "missing BAD_ACCURACY mapping");
    assert.ok(t.includes("STALE_FIX"), "missing STALE_FIX mapping");
    assert.ok(t.includes("VisitApiError"), "missing VisitApiError handling");
    assert.ok(t.includes("collect-status"), "missing status testID");
    assert.ok(t.includes("e.detail"), "must show server detail for validation errors");
  });

  it("triggers haptics on success and notifies parent", () => {
    const t = read(mapPath);
    assert.ok(t.includes("expo-haptics"), "missing haptics import");
    assert.ok(t.includes("notificationAsync"), "missing haptics trigger");
    assert.ok(t.includes("Success"), "missing success haptic type");
    assert.ok(t.includes("onCollected"), "missing onCollected callback");
  });

  it("second tap on collected POI does not duplicate visit", () => {
    const t = read(mapPath);
    const en = read(sharedEnPath);
    assert.ok(t.includes("selectedCollected"), "missing collected guard");
    assert.ok(t.includes("collecting"), "missing in-flight guard");
    // early return prevents duplicate POST when already collected
    assert.ok(
      t.includes("selectedCollected) return") ||
        t.includes("selectedCollected ||") ||
        t.includes("isCollected"),
      "missing duplicate guard before postVisit",
    );
    assert.ok(t.includes("detail.collectedBtn"), "done state must use detail.collectedBtn i18n key");
    assert.ok(en.includes("Collected"), "en dict must keep Collected label for done state");
  });

  it("reuses shared tokens and haversine, no duplicate geo math", () => {
    const t = read(mapPath);
    assert.ok(t.includes("@su-tu/shared"), "missing shared import");
    assert.ok(t.includes("haversineMeters"), "missing haversine import");
    assert.ok(t.includes("categoryTokens"), "missing tokens import");
    assert.ok(!t.includes("6371000"), "must not duplicate haversine math");
  });
});

describe("App tabs scaffold", () => {
  it("has Map and List bottom tabs with profile in settings", () => {
    const t = read(appPath);
    assert.ok(t.includes("nav.map"), "Map tab must use nav.map i18n key");
    assert.ok(t.includes("nav.list"), "List tab must use nav.list i18n key");
    assert.ok(t.includes("tab-map"), "missing tab-map testID");
    assert.ok(t.includes("tab-list"), "missing tab-list testID");
    assert.ok(!t.includes("tab-profile"), "Profile must not be a bottom tab");
    assert.ok(t.includes("settings-profile"), "missing settings-profile testID");
    assert.ok(t.includes("profile-back"), "missing profile-back testID");
  });

  it("List shows same filtered POIs", () => {
    const t = read(appPath);
    assert.ok(t.includes("FlatList") || t.includes("filteredPois"), "missing filtered list");
    assert.ok(t.includes("filteredPois"), "missing shared filtered state");
  });

  it("Profile shows login hint when logged out plus live stats when logged in", () => {
    const t = read(appPath);
    const en = read(sharedEnPath);
    assert.ok(
      t.includes("auth.loginHint") || t.toLowerCase().includes("log in"),
      "missing login hint",
    );
    assert.ok(en.includes("Log in to see your stats"), "en dict must keep login hint");
    assert.ok(t.includes("login-hint"), "missing login-hint testID for logged-out state");
    assert.ok(t.includes("profile-screen"), "missing profile-screen testID");
    assert.ok(!t.includes("stats-placeholder"), "must replace stats-placeholder with live stats");
    assert.ok(t.includes("stats-card"), "missing stats-card for live stats");
    assert.ok(t.includes("stats-loading"), "missing stats-loading state");
    assert.ok(t.includes("stats-error"), "missing stats-error state");
  });

  it("Profile renders total collected, completion pct and per-category breakdown", () => {
    const t = read(appPath);
    assert.ok(t.includes("fetchStats"), "Profile must call fetchStats");
    assert.ok(t.includes("stats-total"), "missing total collected testID");
    assert.ok(t.includes("stats-completion"), "missing completion pct testID");
    assert.ok(t.includes("by_category"), "missing per-category breakdown");
    assert.ok(t.includes("stat-"), "missing per-category stat- testID");
    assert.ok(t.includes("completion_pct"), "missing completion_pct display");
    assert.ok(t.includes("GET /me/stats") || t.includes("/me/stats"), "missing GET /me/stats reference");
  });

  it("Profile handles unauthorized gracefully and reuses local counts", () => {
    const t = read(appPath);
    assert.ok(
      t.includes("statsUnauthorized") || t.includes("unauthorized"),
      "missing unauthorized state",
    );
    assert.ok(t.includes("collectedCount"), "must reuse collectedCount fallback");
    assert.ok(t.includes("filteredPois.length"), "must reuse filteredPois for local context");
    assert.ok(
      t.includes("stats-local") || t.includes("On this map"),
      "missing local fallback line",
    );
    assert.ok(
      t.includes('activeTab !== "profile"') || t.includes('activeTab === "profile"'),
      "stats fetch must be gated to profile tab",
    );
  });

  it("marks collected without refetch via onCollected", () => {
    const t = read(appPath);
    assert.ok(t.includes("onCollected"), "missing onCollected wiring");
    assert.ok(t.includes("handleCollected"), "missing collected handler");
    assert.ok(t.includes("setVisitedIds"), "missing visitedIds update");
    assert.ok(t.includes("new Set"), "must clone visitedIds set on collect");
    // handler must not refetch - it updates locally
    const handlerIdx = t.indexOf("handleCollected");
    const handlerSlice = t.slice(handlerIdx, handlerIdx + 800);
    assert.ok(!handlerSlice.includes("fetchMyVisits"), "must not refetch visits on collect");
    assert.ok(!handlerSlice.includes("fetchPois"), "must not refetch pois on collect");
  });

  it("reuses shared haversine, no duplicate geo math, no direct post", () => {
    const t = read(appPath);
    assert.ok(!t.includes("6371000"), "must reuse shared haversine");
    assert.ok(t.includes("haversineMeters"), "List distance must use shared haversine");
  });
});

describe("bbox helpers follow 13.3", () => {
  function bboxFromRegion(region) {
    const minLat = region.latitude - region.latitudeDelta / 2;
    const maxLat = region.latitude + region.latitudeDelta / 2;
    const minLon = region.longitude - region.longitudeDelta / 2;
    const maxLon = region.longitude + region.longitudeDelta / 2;
    const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
    return [
      clamp(minLon, -180, 180).toFixed(5),
      clamp(minLat, -90, 90).toFixed(5),
      clamp(maxLon, -180, 180).toFixed(5),
      clamp(maxLat, -90, 90).toFixed(5),
    ].join(",");
  }

  function isBboxUsable(bbox) {
    if (!bbox) return false;
    const parts = bbox.split(",").map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return false;
    const [minLon, minLat, maxLon, maxLat] = parts;
    if (minLon >= maxLon || minLat >= maxLat) return false;
    if (minLon < -180 || maxLon > 180 || minLat < -90 || maxLat > 90) return false;
    if (maxLon - minLon > 2 || maxLat - minLat > 2) return false;
    return true;
  }

  it("formats CZ region to bbox string", () => {
    const bbox = bboxFromRegion({ latitude: 49.8, longitude: 15.5, latitudeDelta: 1, longitudeDelta: 1 });
    assert.equal(bbox, "15.00000,49.30000,16.00000,50.30000");
    assert.ok(isBboxUsable(bbox));
  });

  it("rejects bbox larger than 2deg", () => {
    assert.equal(isBboxUsable("12.00000,48.50000,19.00000,51.10000"), false);
    assert.equal(isBboxUsable("15.00000,49.30000,16.00000,50.30000"), true);
  });
});

describe("collect flow wiring S11 S13.1 S13.2 S9.3", () => {
  it("postVisit payload matches S13.1 visit shape", () => {
    const t = read(apiPath);
    assert.ok(t.includes("poi_id"), "missing poi_id");
    assert.ok(t.includes("accuracy"), "missing accuracy");
    assert.ok(t.includes("timestamp"), "missing timestamp");
    assert.ok(t.includes("client_uuid"), "missing client_uuid");
  });

  it("MapScreen sends fix lat lon accuracy timestamp plus uuid", () => {
    const t = read(mapPath);
    assert.ok(t.includes("lat: userLocation.lat"), "missing fix lat");
    assert.ok(t.includes("lon: userLocation.lon"), "missing fix lon");
    assert.ok(t.includes("newClientUuid"), "missing uuid generation");
    assert.ok(t.includes("timestamp"), "missing fix timestamp");
  });

  it("TOO_FAR detail carries distance plus required radius", () => {
    const t = read(mapPath);
    // server detail per Appendix A is "<dist>m away, need within <radius>m"
    // mobile must surface e.detail verbatim for TOO_FAR
    assert.ok(t.includes("TOO_FAR"), "missing TOO_FAR");
    const idx = t.indexOf("TOO_FAR");
    const slice = t.slice(Math.max(0, idx - 400), idx + 600);
    assert.ok(slice.includes("e.detail"), "TOO_FAR must show server detail");
  });
});

describe("mobile email auth S12", () => {
  it("exports login hitting /auth/login with SecureStore pair", () => {
    const t = read(apiPath);
    assert.ok(t.includes("export async function login"), "missing login export");
    assert.ok(t.includes("/auth/login"), "login must hit /auth/login");
    assert.ok(t.includes("setItemAsync"), "login must use SecureStore setItemAsync");
    assert.ok(
      t.includes('setItemAsync("access_token"'),
      "login must store access_token key",
    );
    assert.ok(
      t.includes('setItemAsync("refresh_token"'),
      "login must store refresh_token key",
    );
    assert.ok(t.includes("access_token"), "missing access_token key");
    assert.ok(t.includes("refresh_token"), "missing refresh_token key");
    assert.ok(t.includes("slice(0, 300)"), "login error must include first 300 chars");
    assert.ok(!t.includes("localStorage"), "mobile must use SecureStore, not localStorage");
  });

  it("exports logout hitting /auth/logout and clearing both keys", () => {
    const t = read(apiPath);
    assert.ok(t.includes("export async function logout"), "missing logout export");
    assert.ok(t.includes("/auth/logout"), "logout must hit /auth/logout");
    assert.ok(t.includes("getItemAsync"), "logout must read stored refresh token");
    assert.ok(t.includes("refresh"), "logout must send refresh token");
    assert.ok(t.includes("deleteItemAsync"), "logout must use SecureStore deleteItemAsync");
    assert.ok(
      t.includes('deleteItemAsync("access_token"'),
      "logout must delete access_token key",
    );
    assert.ok(
      t.includes('deleteItemAsync("refresh_token"'),
      "logout must delete refresh_token key",
    );
    assert.ok(!t.includes("localStorage"), "mobile must use SecureStore, not localStorage");
  });

  it("Profile login form has four testIDs plus logout-button with refetch", () => {
    const t = read(appPath);
    assert.ok(t.includes("login-email"), "missing login-email testID");
    assert.ok(t.includes("login-password"), "missing login-password testID");
    assert.ok(t.includes("login-submit"), "missing login-submit testID");
    assert.ok(t.includes("login-error"), "missing login-error testID");
    assert.ok(t.includes("logout-button"), "missing logout-button testID");
    const loginIdx = t.indexOf("handleLogin");
    assert.ok(loginIdx >= 0, "missing handleLogin");
    const loginSlice = t.slice(loginIdx, loginIdx + 1200);
    assert.ok(loginSlice.includes("login("), "login handler must call login()");
    assert.ok(loginSlice.includes("fetchStats"), "login must refetch stats");
    assert.ok(loginSlice.includes("fetchMyVisits"), "login must refetch visits");
    const logoutIdx = t.indexOf("handleLogout");
    assert.ok(logoutIdx >= 0, "missing handleLogout");
    const logoutSlice = t.slice(logoutIdx, logoutIdx + 900);
    assert.ok(logoutSlice.includes("logout()"), "logout handler must call logout()");
    assert.ok(logoutSlice.includes("setStats"), "logout must clear stats state");
    assert.ok(logoutSlice.includes("setVisitedIds"), "logout must clear visitedIds state");
  });

  it("auth UI lives in profile-screen branch with stats-card intact", () => {
    const t = read(appPath);
    const profileIdx = t.indexOf("profile-screen");
    assert.ok(profileIdx >= 0, "missing profile-screen branch");
    for (const id of [
      "login-email",
      "login-password",
      "login-submit",
      "login-error",
      "logout-button",
    ]) {
      const idIdx = t.indexOf(id);
      assert.ok(idIdx > profileIdx, `${id} must be inside profile-screen branch`);
    }
    assert.ok(t.includes("stats-card"), "stats-card must remain");
    assert.ok(t.includes("login-hint"), "login-hint must remain");
  });
});
