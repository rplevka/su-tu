import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  closeMapSheets,
  mapSheetsOpen,
  onlyMapSheet,
} from "../components/sheetStack";

const here = path.dirname(fileURLToPath(import.meta.url));
const page = fs.readFileSync(path.join(here, "MapPage.tsx"), "utf8");
const main = fs.readFileSync(path.join(here, "..", "main.tsx"), "utf8");
const mapView = fs.readFileSync(path.join(here, "..", "components", "MapView.tsx"), "utf8");
const mapCss = fs.readFileSync(path.join(here, "..", "styles", "map.css"), "utf8");
const shellCss = fs.readFileSync(path.join(here, "..", "styles", "shell.css"), "utf8");
const indexCss = fs.readFileSync(path.join(here, "..", "index.css"), "utf8");
const floatingControl = fs.readFileSync(
  path.join(here, "..", "components", "FloatingControl.tsx"),
  "utf8",
);
const listPanel = fs.readFileSync(
  path.join(here, "..", "components", "ListPanel.tsx"),
  "utf8",
);
const markerBadge = fs.readFileSync(
  path.join(here, "..", "lib", "markerBadge.ts"),
  "utf8",
);

describe("map shell", () => {
  it("uses floating filter, settings and list controls", () => {
    expect(page).toContain("open-filters");
    expect(page).toContain("open-settings");
    expect(page).toContain("open-list");
    expect(page).toContain("FloatingControl");
    expect(floatingControl).toContain("floating-control");
    expect(floatingControl).toContain("aria-label");
    expect(page).not.toContain("filter-bar");
    expect(page).not.toContain("view-toggle");
  });
  it("keeps marker selected and collected states", () => {
    expect(mapView).toContain("selected");
    expect(mapView).toContain("collected");
    expect(markerBadge).toContain("brand-badge");
  });
  it("uses data-driven category chips", () => {
    expect(page).toContain("categories");
    expect(page).toContain("FilterSheet");
  });
  it("builds every map panel on the shared Sheet", () => {
    expect(listPanel).toContain("list-panel");
    expect(listPanel).toContain('from "./Sheet"');
    expect(page).toContain("ListPanel");
    expect(indexCss).not.toContain(".map-header");
    expect(indexCss).not.toContain(".filter-bar");
    expect(indexCss).not.toContain(".view-toggle");
    expect(indexCss).not.toContain(".map-footer");
    expect(indexCss).not.toContain(".bottom-sheet");
    expect(indexCss).not.toContain(".locate-btn");
    expect(indexCss).not.toContain(".map-controls");
    expect(indexCss).not.toContain(".map-loading");
    expect(indexCss).not.toContain(".map-cluster-hint");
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
  it("sizes floating controls from the shared 44 px control token", () => {
    expect(shellCss).toMatch(
      /\.floating-control\s*\{[^}]*width:\s*var\(--control-size\)[^}]*height:\s*var\(--control-size\)/,
    );
  });

  it("keeps small chips at the 44 px minimum in filter and settings sheets", () => {
    expect(mapCss).toContain(".filter-sheet .chip--small");
    expect(mapCss).toContain(".settings-sheet .chip--small");
    expect(mapCss).toContain(".list-panel .chip--small");
    expect(mapCss).toContain("min-height: var(--control-size)");
  });

  it("gives the short CS and EN chips a 44 px minimum width", () => {
    const chipRule =
      mapCss.match(/\.filter-sheet \.chip--small,[\s\S]*?\}/)?.[0] ?? "";
    expect(chipRule).toContain("min-height: var(--control-size)");
    expect(chipRule).toContain("min-width: var(--control-size)");
  });
});

describe("style load order", () => {
  it("loads map css from main after shell css", () => {
    const indexIdx = main.indexOf('"./index.css"');
    const baseIdx = main.indexOf('"./styles/base.css"');
    const shellIdx = main.indexOf('"./styles/shell.css"');
    const mapIdx = main.indexOf('"./styles/map.css"');
    expect(baseIdx).toBeGreaterThan(indexIdx);
    expect(shellIdx).toBeGreaterThan(baseIdx);
    expect(mapIdx).toBeGreaterThan(shellIdx);
    expect(page).not.toContain("styles/map.css");
  });
});

describe("collected marker treatment", () => {
  it("does not clip the collected check badge", () => {
    expect(mapView).not.toContain("el.style.overflow");
    const badgeRule = mapCss.match(/\.brand-badge \{[^}]*\}/)?.[0] ?? "";
    expect(badgeRule).toContain("overflow: visible");
  });

  it("targets the marker element that carries the brand badge class", () => {
    expect(mapCss).toContain(".poi-marker--collected.brand-badge svg");
    expect(mapCss).not.toContain(".poi-marker--collected .brand-badge svg");
    expect(mapCss).toContain(".poi-marker--collected.brand-badge--generic");
  });

  it("keeps the green check badge in the marker markup", () => {
    expect(mapView).toContain("poi-marker--collected");
    expect(mapView).toContain('badge.textContent = "✓"');
    expect(mapView).toMatch(/badge\.style\.top = "-5px"/);
    expect(mapView).toMatch(/badge\.style\.right = "-5px"/);
  });
});

describe("poi deep link guard", () => {
  it("detects an open map sheet", () => {
    expect(mapSheetsOpen(closeMapSheets())).toBe(false);
    expect(mapSheetsOpen(onlyMapSheet("filters"))).toBe(true);
    expect(mapSheetsOpen(onlyMapSheet("settings"))).toBe(true);
    expect(mapSheetsOpen(onlyMapSheet("list"))).toBe(true);
  });

  it("fetches the deep-linked POI immediately without waiting for the full map load", () => {
    expect(page).toContain("fetchPoiById(id)");
    expect(page).toContain("focusOnPoi(poi)");
    expect(page).not.toContain("isLoading || selected?.properties.id === id");
  });

  it("closes the open sheet before selecting the deep-linked POI", () => {
    const effect = page.slice(page.indexOf("const found = allFeatures.find"));
    expect(page).toContain(
      "setSheets((current) => (mapSheetsOpen(current) ? closeMapSheets() : current));",
    );
    expect(effect.indexOf("setSheets(")).toBeGreaterThan(-1);
    expect(effect.indexOf("setSheets(")).toBeLessThan(effect.indexOf("setSelected("));
  });
});
