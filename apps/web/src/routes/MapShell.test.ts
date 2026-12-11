import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  closeMapSheets,
  onlyMapSheet,
} from "../components/sheetStack";

const here = path.dirname(fileURLToPath(import.meta.url));
const page = fs.readFileSync(path.join(here, "MapPage.tsx"), "utf8");
const mapView = fs.readFileSync(path.join(here, "..", "components", "MapView.tsx"), "utf8");
const mapCss = fs.readFileSync(path.join(here, "..", "styles", "map.css"), "utf8");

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

describe("single-sheet state", () => {
  it("opens exactly one map sheet at a time", () => {
    expect(onlyMapSheet("filters")).toEqual({
      filters: true,
      settings: false,
      list: false,
    });
    expect(onlyMapSheet("settings")).toEqual({
      filters: false,
      settings: true,
      list: false,
    });
    expect(onlyMapSheet("list")).toEqual({
      filters: false,
      settings: false,
      list: true,
    });
    expect(closeMapSheets()).toEqual({
      filters: false,
      settings: false,
      list: false,
    });
  });

  it("wires MapPage to close the POI sheet and siblings on open", () => {
    expect(page).toContain('onlyMapSheet("filters")');
    expect(page).toContain('onlyMapSheet("settings")');
    expect(page).toContain('onlyMapSheet("list")');
    expect(page).toContain("if (selected) handleClose();");
    expect(page).toContain('open={sheets.filters}');
    expect(page).toContain('open={sheets.settings}');
    expect(page).toContain("sheets.list &&");
  });
});

describe("sheet touch targets", () => {
  it("keeps small chips at the 44 px minimum in filter and settings sheets", () => {
    expect(mapCss).toContain(".filter-sheet .chip--small");
    expect(mapCss).toContain(".settings-sheet .chip--small");
    expect(mapCss).toContain(".list-panel .chip--small");
    expect(mapCss).toContain("min-height: var(--control-size)");
  });
});
