import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const api = fs.readFileSync(path.join(root, "src", "lib", "api.ts"), "utf8");
const screen = fs.readFileSync(path.join(root, "src", "screens", "MapScreen.tsx"), "utf8");
const shared = fs.readFileSync(path.join(root, "..", "..", "packages", "shared", "src", "visit.ts"), "utf8");

describe("mobile visit transport and photos", () => {
  it("exports transport helpers and photo upload API", () => {
    for (const token of [
      "uploadVisitPhoto",
      "visitPhotoUrl",
      "TransportMode",
      "VisitPhoto",
      "transport?: TransportMode",
      "photos: VisitPhoto[]",
    ]) {
      assert.ok(api.includes(token), `api missing ${token}`);
    }
    for (const token of ["TRANSPORT_MODES", "walk", "bike", "car", "raft"]) {
      assert.ok(shared.includes(token), `shared missing ${token}`);
    }
  });

  it("renders transport controls and up to five photo picker items", () => {
    for (const token of [
      "TRANSPORT_MODES",
      "review-transport-${value}",
      "handlePickVisitPhotos",
      "review-photos-input",
      "review-photo-preview-",
      "bookTransport",
      "bookPhotos",
      "visit-book-transport-",
      "ImagePicker",
      "ImageManipulator",
      "MAX_VISIT_PHOTOS",
      "uploadVisitPhoto",
      "visitPhotoUrl",
    ]) {
      assert.ok(screen.includes(token), `screen missing ${token}`);
    }
  });

  it("uses localized keys for the new controls", () => {
    for (const key of [
      "detail.reviewTransport",
      "detail.transportWalk",
      "detail.transportBike",
      "detail.transportCar",
      "detail.transportRaft",
      "detail.reviewPhotos",
      "detail.addPhotos",
      "detail.photoLimit",
      "detail.photoUploadFailed",
    ]) {
      const combined = `${screen}\n${shared}`;
      assert.ok(combined.includes(key), `missing ${key}`);
    }
  });
});
