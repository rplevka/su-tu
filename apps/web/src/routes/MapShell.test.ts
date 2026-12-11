import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = path.dirname(fileURLToPath(import.meta.url));
const page = fs.readFileSync(path.join(here, "MapPage.tsx"), "utf8");
const mapView = fs.readFileSync(path.join(here, "..", "components", "MapView.tsx"), "utf8");

describe("map shell", () => {
  it("uses floating filter and settings controls", () => {
    expect(page).toContain("open-filters");
    expect(page).toContain("open-settings");
    expect(page).toContain("FloatingControl");
    expect(page).not.toContain("filter-bar");
    expect(page).not.toContain("view-toggle");
  });
  it("keeps marker selected and collected states", () => {
    expect(mapView).toContain("selected");
    expect(mapView).toContain("collected");
  });
  it("uses data-driven category chips", () => {
    expect(page).toContain("categories");
    expect(page).toContain("FilterSheet");
  });
});

it("has phone-safe shell CSS", () => {
  const css = fs.readFileSync(path.join(here, "..", "styles", "map.css"), "utf8");
  expect(css).toContain("@media (max-width: 640px)");
  expect(css).toContain("env(safe-area-inset");
  expect(css).toContain("100dvh");
});
