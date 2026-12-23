// @ts-nocheck
import { describe, it, expect, vi, afterEach } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { listStaging, reviewStaging, createInvitation, listInvitations, revokeInvitation } from "../lib/api";
import { AdminPage } from "./AdminPage";

const here = path.dirname(fileURLToPath(import.meta.url));
const apiPath = path.join(here, "..", "lib", "api.ts");
const pagePath = path.join(here, "AdminPage.tsx");
const mapPath = path.join(here, "..", "components", "AdminMovePinMap.tsx");
const reviewMapPath = path.join(here, "..", "components", "AdminReviewMap.tsx");
const cssPath = path.join(here, "..", "styles", "admin.css");
const apiSrc = fs.readFileSync(apiPath, "utf8");
const pageSrc = fs.readFileSync(pagePath, "utf8");
const mapSrc = fs.readFileSync(mapPath, "utf8");
const reviewMapSrc = fs.readFileSync(reviewMapPath, "utf8");
const adminCssSrc = fs.readFileSync(cssPath, "utf8");

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("admin staging api client (api.ts)", () => {
  it("contains /admin/staging endpoint", () => {
    expect(apiSrc).toContain("/admin/staging");
    expect(listStaging.toString()).toContain("/admin/staging");
    expect(reviewStaging.toString()).toContain("/admin/staging");
  });

  it("uses PATCH for review", () => {
    expect(apiSrc).toContain("PATCH");
    expect(reviewStaging.toString()).toContain("PATCH");
  });

  it("listStaging sends GET with status/limit/offset and returns items/total", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(String(url)).toContain("/admin/staging");
      expect(String(url)).toContain("status=pending");
      expect(String(url)).toContain("limit=");
      expect(String(url)).toContain("offset=");
      return new Response(JSON.stringify({ items: [], total: 0 }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);
    const data = await listStaging("pending", 20, 0);
    expect(data).toEqual({ items: [], total: 0 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("listStaging sends a trimmed name filter and omits blank names", async () => {
    const urls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: unknown) => {
        urls.push(String(url));
        return new Response(JSON.stringify({ items: [], total: 0 }), { status: 200 });
      }),
    );
    await listStaging("pending", 20, 0, "  Punkva ");
    await listStaging("pending", 20, 0, "   ");
    expect(urls[0]).toContain("/admin/staging");
    expect(urls[0]).toContain("name=Punkva");
    expect(urls[1]).not.toContain("name=");
  });

  it("reviewStaging sends optional coordinates with approve", async () => {
    let body: Record<string, unknown> | null = null;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: unknown, init?: RequestInit) => {
        body = JSON.parse(String(init?.body ?? "{}"));
        return new Response(JSON.stringify({ staging: { id: 42, status: "approved" } }), {
          status: 201,
        });
      }),
    );
    await reviewStaging(42, "approve", { lat: 49.3724, lon: 16.7297 });
    expect(body).toEqual({ action: "approve", lat: 49.3724, lon: 16.7297 });
  });

  it("reviewStaging sends PATCH with action and throws status plus body slice on failure", async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      expect(String(url)).toContain("/admin/staging/42");
      expect(init?.method).toBe("PATCH");
      expect(String(init?.body)).toContain("approve");
      return new Response(JSON.stringify({ items: [], total: 0 }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);
    await reviewStaging(42, "approve");

    const body = "x".repeat(500);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(body, { status: 403 })),
    );
    await expect(listStaging("pending", 20, 0)).rejects.toThrow(/403/);
    try {
      await listStaging("pending", 20, 0);
    } catch (e) {
      expect((e as Error).message).toContain("403");
      expect((e as Error).message.length).toBeLessThan(600);
    }
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(body, { status: 500 })),
    );
    await expect(reviewStaging(1, "reject")).rejects.toThrow(/500/);
  });
});

describe("AdminPage", () => {
  it("contains required data-testid patterns", () => {
    for (const id of [
      "admin-page",
      "admin-denied",
      "staging-list",
      "staging-row-",
      "approve-",
      "reject-",
      "admin-error",
    ]) {
      expect(pageSrc).toContain(id);
    }
    expect(AdminPage.toString()).toContain("admin-page");
    expect(AdminPage.toString()).toContain("staging-list");
  });

  it("wires fetchMe, listStaging and reviewStaging", () => {
    for (const fn of ["fetchMe", "listStaging", "reviewStaging"]) {
      expect(pageSrc).toContain(fn);
    }
    const src = AdminPage.toString();
    expect(src).toContain("fetchMe");
    expect(src).toContain("listStaging");
    expect(src).toContain("reviewStaging");
  });

  it("approve/reject triggers a list refetch", async () => {
    // Static: review handler refetches via loadStaging/listStaging without reload
    expect(pageSrc).toContain("reviewStaging");
    expect(pageSrc).toContain("loadStaging");
    const idxReview = pageSrc.indexOf("await reviewStaging");
    const idxRefetch = pageSrc.lastIndexOf("await loadStaging");
    expect(idxReview).toBeGreaterThan(-1);
    expect(idxRefetch).toBeGreaterThan(-1);
    expect(idxRefetch).toBeGreaterThan(idxReview);
    expect(pageSrc).not.toContain("window.location.reload");

    // Behavioral: approve then list = PATCH then GET (no reload)
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ url: String(url), init });
        if ((init?.method ?? "GET") === "PATCH") {
          return new Response(JSON.stringify({ staging: { id: 7, status: "approved" } }), {
            status: 201,
          });
        }
        return new Response(JSON.stringify({ items: [], total: 0 }), { status: 200 });
      }),
    );
    await reviewStaging(7, "approve");
    await listStaging("pending", 50, 0);
    expect(calls.length).toBe(2);
    expect(calls[0].init?.method).toBe("PATCH");
    expect(calls[0].url).toContain("/admin/staging/7");
    expect(String(calls[0].init?.body)).toContain("approve");
    expect(calls[1].url).toContain("/admin/staging");
    expect(calls[1].url).toContain("status=pending");

    calls.length = 0;
    await reviewStaging(8, "reject");
    await listStaging("pending", 50, 0);
    expect(calls.length).toBe(2);
    expect(calls[0].url).toContain("/admin/staging/8");
    expect(String(calls[0].init?.body)).toContain("reject");
  });
});

describe("AdminPage gamification category config", () => {
  it("renders the four gamification config inputs", () => {
    for (const id of [
      "category-base-points",
      "category-cooldown-days",
      "category-revisit-pct",
      "category-revisit-cap",
    ]) {
      expect(pageSrc).toContain(id);
    }
    expect(pageSrc).toContain("admin.basePoints");
    expect(pageSrc).toContain("admin.cooldownDays");
    expect(pageSrc).toContain("admin.revisitPct");
    expect(pageSrc).toContain("admin.revisitCap");
  });

  it("loads gamification values from category config and patches them back", () => {
    expect(pageSrc).toContain('cfg["base_points"]');
    expect(pageSrc).toContain('cfg["revisit_cooldown_days"]');
    expect(pageSrc).toContain('cfg["revisit_points_pct"]');
    expect(pageSrc).toContain('cfg["max_paid_revisits_per_year"]');
    expect(pageSrc).toContain('config["base_points"] = ');
    expect(pageSrc).toContain('config["revisit_cooldown_days"] = ');
    expect(pageSrc).toContain('config["revisit_points_pct"] = ');
    expect(pageSrc).toContain('config["max_paid_revisits_per_year"] = ');
    expect(pageSrc).toContain("patchCategoryConfig");
  });

  it("keeps the existing radius and accuracy fields working", () => {
    expect(pageSrc).toContain("category-radius");
    expect(pageSrc).toContain("category-accuracy");
    expect(pageSrc).toContain('config["default_radius_m"]');
    expect(pageSrc).toContain('config["max_accuracy_m"]');
  });
});

describe("AdminPage invitations", () => {
  it("has a create form, one-time url plus copy button and revoke rows", () => {
    for (const id of [
      "invitations-section",
      "invitation-role",
      "invitation-email",
      "invitation-expiry",
      "invitation-note",
      "invitation-create",
      "invitation-url",
      "invitation-copy",
      "invitation-list",
      "invitation-revoke-",
      "invitation-success",
      "invitation-error",
    ]) {
      expect(pageSrc).toContain(id);
    }
    expect(pageSrc).toContain("createInvitation");
    expect(pageSrc).toContain("listInvitations");
    expect(pageSrc).toContain("revokeInvitation");
  });

  it("creates an invitation then refetches the list", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ url: String(url), init });
        if ((init?.method ?? "GET") === "POST") {
          return new Response(
            JSON.stringify({
              id: 11,
              url: "http://localhost:15173/register#invite=tok-11",
              role: "user",
              email: null,
              expires_at: "2026-01-08T10:00:00Z",
              created_at: "2026-01-01T10:00:00Z",
            }),
            { status: 201 },
          );
        }
        return new Response(JSON.stringify({ items: [], total: 0, limit: 50, offset: 0 }), {
          status: 200,
        });
      }),
    );
    const created = await createInvitation({ role: "user", expires_in_days: 7 });
    await listInvitations({ status: "all", limit: 50, offset: 0 });
    expect(created.url).toContain("/register#invite=");
    expect(calls.length).toBe(2);
    expect(calls[0].url).toContain("/admin/invitations");
    expect(calls[0].init?.method).toBe("POST");
    expect(calls[1].url).toContain("/admin/invitations");
    expect(calls[1].url).toContain("status=all");
  });

  it("revokes a pending invite then refetches the list without a reload", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ url: String(url), init });
        if (String(url).includes("/revoke")) {
          return new Response(
            JSON.stringify({
              invitation: {
                id: 12,
                role: "user",
                email: null,
                note: null,
                status: "revoked",
                created_by: "admin@example.com",
                used_by: null,
                created_at: "2026-01-01T10:00:00Z",
                expires_at: "2026-01-08T10:00:00Z",
                used_at: null,
                revoked_at: "2026-01-02T10:00:00Z",
              },
            }),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify({ items: [], total: 0, limit: 50, offset: 0 }), {
          status: 200,
        });
      }),
    );
    const revoked = await revokeInvitation(12);
    await listInvitations({ status: "pending" });
    expect(revoked.status).toBe("revoked");
    expect(calls.length).toBe(2);
    expect(calls[0].url).toContain("/admin/invitations/12/revoke");
    expect(calls[0].init?.method).toBe("POST");
    expect(calls[1].url).toContain("status=pending");
    const revokeIdx = pageSrc.indexOf("await revokeInvitation(id)");
    const refetchIdx = pageSrc.indexOf("await loadInvitations();", revokeIdx);
    expect(revokeIdx).toBeGreaterThan(-1);
    expect(refetchIdx).toBeGreaterThan(revokeIdx);
  });
});

describe("AdminPage review interface", () => {
  it("has a name filter and a selected-point review with map", () => {
    for (const id of [
      "staging-name-filter",
      "staging-filter-apply",
      "staging-filter-clear",
      "staging-review-panel",
      "staging-review-approve",
      "staging-review-reject",
      "staging-review-empty",
      "staging-review-reset",
      "staging-review-coords",
      "staging-select-",
    ]) {
      expect(pageSrc).toContain(id);
    }
    expect(pageSrc).toContain("AdminReviewMap");
    expect(pageSrc).toContain("applyStagingNameFilter");
    expect(pageSrc).toContain('listStaging("pending", 50, 0, name)');
    expect(pageSrc).toContain("selectedStaging.metadata");
    expect(pageSrc).toContain('t("admin.stagingNoMatch")');
    expect(pageSrc).toContain('t("admin.reviewTitle")');
    expect(pageSrc).toContain("handleStagingMapPick");
    expect(pageSrc).toContain("handleResetStagingPosition");
    expect(pageSrc).toContain('reviewStaging(id, "approve", picked)');
    expect(pageSrc).toContain("stagingPositions");
  });

  it("renders an interactive MapLibre preview for the selected point", () => {
    expect(reviewMapSrc).toContain('data-testid="admin-review-map"');
    expect(reviewMapSrc).toContain("resolveMapStyle");
    expect(reviewMapSrc).toContain("new maplibregl.Map");
    expect(reviewMapSrc).toContain("new maplibregl.Marker");
    expect(reviewMapSrc).toContain("map.on(\"click\"");
    expect(reviewMapSrc).toContain("onPick");
    expect(reviewMapSrc).toContain("targetLat");
    expect(reviewMapSrc).toContain("targetLon");
    expect(reviewMapSrc).toContain("flyTo");
    expect(reviewMapSrc).toContain("admin.reviewMapHint");
    expect(reviewMapSrc).toContain("admin.reviewMapUnavailable");
    expect(pageSrc).not.toContain("window.location.reload");
  });

  it("puts the review map above the list on narrow screens", () => {
    const mobileCss = adminCssSrc.slice(adminCssSrc.indexOf("@media (max-width: 900px)"));
    expect(mobileCss).toContain(".admin-review-panel");
    expect(mobileCss).toContain("order: -1");
    expect(mobileCss).toContain(".admin-review-list");
    expect(mobileCss).toContain("order: 1");
    expect(mobileCss).toContain("max-height: 55vh");
  });
});

describe("AdminPage layout", () => {
  it("uses a multi-purpose title and logical section anchors", () => {
    expect(pageSrc).toContain('t("admin.title")');
    expect(pageSrc).toContain('t("admin.subtitle")');
    for (const anchor of [
      "admin-content",
      "admin-pois",
      "admin-ingestion",
      "admin-taxonomy",
      "admin-users",
    ]) {
      expect(pageSrc).toContain(`id="${anchor}"`);
    }
    expect(pageSrc).toContain('t("admin.groupContent")');
    expect(pageSrc).toContain('t("admin.groupPois")');
    expect(pageSrc).toContain('t("admin.groupIngestion")');
    expect(pageSrc).toContain('t("admin.groupTaxonomy")');
    expect(pageSrc).toContain('t("admin.groupUsers")');
  });

  it("does not render a language toggle in admin", () => {
    expect(pageSrc).not.toContain("LanguageToggle");
  });

  it("embeds the POI move map and updates coordinates from map clicks", () => {
    expect(pageSrc).toContain("AdminMovePinMap");
    expect(mapSrc).toContain("admin.moveMapHint");
    expect(mapSrc).toContain("data-testid=\"admin-move-map\"");
    expect(pageSrc).toContain("setMoveLat(nextLat.toFixed(6))");
    expect(pageSrc).toContain("setMoveLon(nextLon.toFixed(6))");
  });

  it("allows fullscreen on both admin review maps", () => {
    expect(mapSrc).toContain("new maplibregl.FullscreenControl()");
    expect(reviewMapSrc).toContain("new maplibregl.FullscreenControl()");
    expect(mapSrc).toContain("ResizeObserver");
    expect(reviewMapSrc).toContain("ResizeObserver");
  });

  it("prefills and auto-loads the move POI from the map fix-position link", () => {
    expect(pageSrc).toContain("useSearchParams");
    expect(pageSrc).toContain('searchParams.get("movePoi")');
    expect(pageSrc).toContain("initialMovePoiId");
    expect(pageSrc).toContain("initialMovePoiLoadedRef");
    expect(pageSrc).toContain("loadMovePoi");
    expect(pageSrc).toContain('window.location.hash !== "#admin-pois"');
    expect(pageSrc).toContain("scrollIntoView");
  });
});
