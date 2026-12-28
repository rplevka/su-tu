import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(here, "..", "..");
const sheetPath = path.join(webRoot, "src", "components", "BottomSheet.tsx");
const apiPath = path.join(webRoot, "src", "lib", "api.ts");
const enPath = path.join(webRoot, "..", "..", "packages", "shared", "src", "i18n", "en.ts");
const csPath = path.join(webRoot, "..", "..", "packages", "shared", "src", "i18n", "cs.ts");

function read(file: string): string {
  return fs.readFileSync(file, "utf8");
}

describe("POI visit book", () => {
  it("adds typed API helpers for the book and review", () => {
    const api = read(apiPath);
    expect(api).toContain("fetchPoiVisitBook");
    expect(api).toContain("saveVisitReview");
    expect(api).toContain("`/pois/${poiId}/visits`");
    expect(api).toContain("`/visits/${visitId}/review`");
    expect(api).toContain("PoiVisitEntry");
    expect(api).toContain("average_rating");
  });

  it("shows a rating picker and optional comment after collecting", () => {
    const sheet = read(sheetPath);
    expect(sheet).toContain('data-testid="review-form"');
    expect(sheet).toContain("review-star-");
    expect(sheet).toContain("review-comment");
    expect(sheet).toContain("review-save");
    expect(sheet).toContain("review-skip");
    expect(sheet).toContain("saveVisitReview");
    expect(sheet).toContain("maxLength={500}");
  });

  it("renders the visit book with public summary and signed-in entries", () => {
    const sheet = read(sheetPath);
    expect(sheet).toContain('data-testid="visit-book"');
    expect(sheet).toContain('data-testid="visit-book-count"');
    expect(sheet).toContain('data-testid="visit-book-last"');
    expect(sheet).toContain('data-testid="visit-book-login"');
    expect(sheet).toContain("book.entries === undefined");
    expect(sheet).toContain("visit-entry-");
    expect(sheet).toContain("entry.comment");
    expect(sheet).toContain("entry.rating");
    expect(sheet).toContain("average_rating");
  });

  it("opens the full visit log from the POI summary", () => {
    const sheet = read(sheetPath);
    expect(sheet).toContain('data-testid="open-visit-log"');
    expect(sheet).toContain('data-testid="visit-log-screen"');
    expect(sheet).toContain("visitLogOpen");
    expect(sheet).toContain('t("detail.bookOpen"');
    const summaryIdx = sheet.indexOf('data-testid="open-visit-log"');
    const detailsIdx = sheet.indexOf('id="poi-sheet-details"');
    expect(summaryIdx).toBeGreaterThan(-1);
    expect(detailsIdx).toBeGreaterThan(-1);
    expect(summaryIdx).toBeLessThan(detailsIdx);
  });

  it("has localized book and review copy in both languages", () => {
    const en = read(enPath);
    const cs = read(csPath);
    for (const key of [
      "detail.bookTitle",
      "detail.bookOpen",
      "detail.bookLoginHint",
      "detail.bookCount",
      "detail.bookLastVisit",
      "detail.bookAverage",
      "detail.reviewPrompt",
      "detail.reviewComment",
      "detail.reviewSave",
      "detail.reviewSkip",
      "detail.reviewSaved",
    ]) {
      expect(en).toContain(`"${key}"`);
      expect(cs).toContain(`"${key}"`);
    }
  });
});

describe("visit transport and photos UI", () => {
  it("provides API helpers and types for transport and visit photos", () => {
    const api = read(apiPath);
    for (const token of [
      "uploadVisitPhoto",
      "visitPhotoUrl",
      "TransportMode",
      "VisitPhoto",
      "photos: VisitPhoto[]",
      "transport?: TransportMode",
    ]) {
      expect(api).toContain(token);
    }
  });

  it("renders transport controls and up to five photo picker items", () => {
    const sheet = read(sheetPath);
    for (const token of [
      "TRANSPORT_MODES",
      "review-transport-${value}",
      "review-photos-input",
      "review-photo-preview",
      "visit-book__transport",
      "visit-book__photos",
      "fileToVisitPhoto",
      "uploadVisitPhoto",
      "MAX_VISIT_PHOTOS",
    ]) {
      expect(sheet).toContain(token);
    }
  });

  it("has localized transport and photo copy", () => {
    const en = read(enPath);
    const cs = read(csPath);
    for (const key of [
      "detail.reviewTransport",
      "detail.transportWalk",
      "detail.transportBike",
      "detail.transportCar",
      "detail.transportRaft",
      "detail.reviewPhotos",
      "detail.addPhotos",
      "detail.photoLimit",
      "detail.removePhoto",
      "detail.photoUploadFailed",
    ]) {
      expect(en).toContain(`"${key}"`);
      expect(cs).toContain(`"${key}"`);
    }
  });
});
