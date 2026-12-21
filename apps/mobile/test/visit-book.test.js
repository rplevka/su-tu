import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const api = fs.readFileSync(path.join(root, "src", "lib", "api.ts"), "utf8");
const screen = fs.readFileSync(path.join(root, "src", "screens", "MapScreen.tsx"), "utf8");

describe("mobile visit book", () => {
  it("exposes book and review API helpers", () => {
    assert.ok(api.includes("fetchPoiVisitBook"));
    assert.ok(api.includes("saveVisitReview"));
    assert.ok(api.includes("/pois/${poiId}/visits"));
    assert.ok(api.includes("/visits/${visitId}/review"));
  });

  it("shows the review picker and a visit log button in the detail card", () => {
    assert.ok(screen.includes("review-star-"));
    assert.ok(screen.includes("review-comment"));
    assert.ok(screen.includes("review-save"));
    assert.ok(screen.includes("review-skip"));
    assert.ok(screen.includes("open-visit-log"));
    assert.ok(screen.includes("visit-log-screen"));
    assert.ok(screen.includes("visitLogOpen"));
    assert.ok(screen.includes("detail.bookOpen"));
    assert.ok(screen.includes("Modal"));
  });

  it("renders the full visit log in the modal with public summary and signed-in entries", () => {
    assert.ok(screen.includes("visit-book"));
    assert.ok(screen.includes("visit-book-count"));
    assert.ok(screen.includes("visit-book-last"));
    assert.ok(screen.includes("visit-book-login"));
    assert.ok(screen.includes("book.entries === undefined"));
    assert.ok(screen.includes("entry.comment"));
    assert.ok(screen.includes("entry.rating"));
  });
});
