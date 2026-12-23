// @ts-nocheck
import { describe, it, expect, vi, afterEach } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { listAdminUsers, patchAdminUser, listAdminUserVisits, rejectAdminVisit } from "../lib/api";

const here = path.dirname(fileURLToPath(import.meta.url));
const panelPath = path.join(here, "AdminUsersPanel.tsx");
const adminPagePath = path.join(here, "..", "routes", "AdminPage.tsx");
const apiPath = path.join(here, "..", "lib", "api.ts");
const panelSrc = fs.readFileSync(panelPath, "utf8");
const adminPageSrc = fs.readFileSync(adminPagePath, "utf8");
const apiSrc = fs.readFileSync(apiPath, "utf8");

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("admin users and submissions UI", () => {
  it("is embedded under the admin users and access group", () => {
    expect(adminPageSrc).toContain("AdminUsersPanel");
    expect(adminPageSrc).toContain("<AdminUsersPanel currentUserId={me.id} />");
    expect(panelSrc).toContain('data-testid="admin-users-section"');
    expect(panelSrc).toContain('data-testid="admin-submissions-section"');
    expect(panelSrc).toContain('data-testid="admin-user-list"');
    expect(panelSrc).toContain('data-testid="admin-visit-list"');
  });

  it("offers search, status filter, activate/deactivate and reject visit controls", () => {
    for (const id of [
      "admin-user-search",
      "admin-user-status",
      "admin-user-refresh",
      "admin-user-toggle-",
      "admin-user-visits-",
      "admin-visit-reject-",
      "admin-visits-error",
      "admin-users-error",
    ]) {
      expect(panelSrc).toContain(id);
    }
    expect(panelSrc).toContain("window.confirm");
    expect(panelSrc).toContain("userMessage");
    expect(panelSrc).not.toContain("(e as Error).message");
  });

  it("exposes API helpers with the expected admin routes and methods", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ url: String(url), init });
        if (String(url).includes("/reject")) {
          return new Response(
            JSON.stringify({
              visit: {
                id: 7,
                user_id: 2,
                poi_id: 1,
                poi_name: "Pramen",
                category_slug: "pramen",
                visited_at: null,
                created_at: null,
                distance_m: 1,
                rating: null,
                comment: null,
                is_verified: true,
                validation_code: "OK",
                status: "removed",
                removed_at: "2026-12-21T00:00:00Z",
                points: 0,
              },
            }),
            { status: 200 }
          );
        }
        if (String(url).includes("/visits")) {
          return new Response(
            JSON.stringify({ user: { id: 2 }, items: [], total: 0, limit: 50, offset: 0 }),
            { status: 200 }
          );
        }
        if (init?.method === "PATCH") {
          return new Response(
            JSON.stringify({
              id: 2,
              email: "u@example.com",
              display_name: "U",
              role: "user",
              is_active: false,
              created_at: null,
              last_login_at: null,
              points: 0,
              visit_count: 0,
              last_visit_at: null,
            }),
            { status: 200 }
          );
        }
        return new Response(JSON.stringify({ items: [], total: 0, limit: 50, offset: 0 }), {
          status: 200,
        });
      })
    );

    await listAdminUsers({ q: "abc", status: "inactive", limit: 10, offset: 5 });
    await patchAdminUser(2, { is_active: false });
    await listAdminUserVisits(2, { limit: 20, offset: 0 });
    const rejected = await rejectAdminVisit(7);

    expect(rejected.status).toBe("removed");
    expect(calls[0].url).toContain("/admin/users?");
    expect(calls[0].url).toContain("q=abc");
    expect(calls[0].url).toContain("status=inactive");
    expect(calls[1].url).toContain("/admin/users/2");
    expect(calls[1].init?.method).toBe("PATCH");
    expect(String(calls[1].init?.body)).toContain('"is_active":false');
    expect(calls[2].url).toContain("/admin/users/2/visits");
    expect(calls[3].url).toContain("/admin/visits/7/reject");
    expect(calls[3].init?.method).toBe("POST");
  });

  it("documents the admin user and visit endpoints in api.ts", () => {
    expect(apiSrc).toContain("listAdminUsers");
    expect(apiSrc).toContain("patchAdminUser");
    expect(apiSrc).toContain("listAdminUserVisits");
    expect(apiSrc).toContain("rejectAdminVisit");
    expect(apiSrc).toContain("/admin/visits/${visitId}/reject");
  });
});
