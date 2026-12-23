// @ts-nocheck
import { describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (relative: string) => fs.readFileSync(path.join(here, "..", relative), "utf8");
const mapView = read("components/MapView.tsx");
const mapCss = read("styles/map.css");

describe("game map fix-position overlay", () => {
  it("renders original and target markers and emits map clicks during fix mode", () => {
    expect(mapView).toContain("export type FixPositionOverlay");
    expect(mapView).toContain("fixPosition?: FixPositionOverlay | null");
    expect(mapView).toContain("onFixPick?: (lat: number, lon: number) => void");
    expect(mapView).toContain("fixPositionRef");
    expect(mapView).toContain("onFixPickRef");
    expect(mapView).toContain('map.on("click", (event) =>');
    expect(mapView).toContain("onFixPickRef.current?.(event.lngLat.lat, event.lngLat.lng)");
    expect(mapView).toContain("fixOriginalMarkerRef");
    expect(mapView).toContain("fixTargetMarkerRef");
    expect(mapView).toContain("map-container--fixing");
    expect(mapCss).toContain(".map-container--fixing");
    expect(mapCss).toMatch(
      /\.map-container--fixing \.maplibregl-canvas\s*\{[^}]*cursor:\s*crosshair;/,
    );
    expect(mapCss).toMatch(
      /\.map-container--fixing \.maplibregl-marker\s*\{[^}]*pointer-events:\s*none;/,
    );
  });

  it("lets fix mode take precedence over candidate point clicks", () => {
    expect(mapView).toContain("if (fixPositionRef.current) return;");
  });
});

const mapPage = read("routes/MapPage.tsx");
const bottomSheet = read("components/BottomSheet.tsx");
const en = read("../../../packages/shared/src/i18n/en.ts");
const cs = read("../../../packages/shared/src/i18n/cs.ts");

describe("MapPage game map fix-position flow", () => {
  it("replaces navigation with in-map fix-position callbacks", () => {
    expect(mapPage).toContain("handleStartFixPosition");
    expect(mapPage).toContain("handleSaveFixPosition");
    expect(mapPage).toContain("handleCancelFixPosition");
    expect(mapPage).toContain("handleFixPick");
    expect(mapPage).toContain("onFixPosition={handleStartFixPosition}");
    expect(mapPage).toContain("fixPosition={");
    expect(mapPage).toContain("onFixPick={handleFixPick}");
    expect(mapPage).toContain("patchPoi");
    expect(mapPage).toContain("queryClient.invalidateQueries({ queryKey: [\"pois\"] })");
    expect(mapPage).not.toContain("movePoi=");
    expect(bottomSheet).not.toContain("/admin?movePoi=");
  });

  it("renders fix-position bar, disabled save before move, errors and success status", () => {
    expect(mapPage).toContain('data-testid="fix-position-bar"');
    expect(mapPage).toContain('data-testid="fix-position-coords"');
    expect(mapPage).toContain('data-testid="fix-position-save"');
    expect(mapPage).toContain('data-testid="fix-position-cancel"');
    expect(mapPage).toContain('data-testid="fix-position-error"');
    expect(mapPage).toContain('data-testid="fix-position-success"');
    expect(mapPage).toContain("disabled={!fixMoved || fixSaving}");
    const saveStart = mapPage.indexOf("const handleSaveFixPosition");
    expect(saveStart).toBeGreaterThan(-1);
    const saveBlock = mapPage.slice(saveStart, saveStart + 1600);
    expect(saveBlock).toContain("if (!fixTarget || !fixMoved) return;");
    expect(saveBlock).toContain("await patchPoi(id, { lat, lon })");
    expect(mapPage).toContain("setFixError(userMessage(e, t))");
    expect(mapPage).toContain("setFixSuccess(t(\"detail.movedTo\"");
    expect(mapPage).toContain("poi={fixTarget ? null : selected}");
  });

  it("keeps fix mode and selected POI unchanged when save fails", () => {
    const saveStart = mapPage.indexOf("const handleSaveFixPosition");
    const catchStart = mapPage.indexOf("} catch (e) {", saveStart);
    const catchEnd = mapPage.indexOf("} finally {", catchStart);
    expect(catchStart).toBeGreaterThan(saveStart);
    expect(catchEnd).toBeGreaterThan(catchStart);
    const catchBlock = mapPage.slice(catchStart, catchEnd);
    expect(catchBlock).toContain("setFixError(userMessage(e, t))");
    expect(catchBlock).not.toContain("setFixTarget(null)");
    expect(catchBlock).not.toContain("setSelected");
  });

  it("keeps fix-position labels in both languages", () => {
    for (const key of [
      "detail.fixPositionHint",
      "detail.fixPositionCoords",
      "detail.fixPositionSave",
      "detail.fixPositionSaving",
      "detail.fixPositionCancel",
    ]) {
      expect(en).toContain(`"${key}"`);
      expect(cs).toContain(`"${key}"`);
    }
  });

  it("discards draft without patching on cancel", () => {
    const cancelStart = mapPage.indexOf("const handleCancelFixPosition");
    const cancelBlock = mapPage.slice(cancelStart, cancelStart + 300);
    expect(cancelBlock).toContain("setFixTarget(null)");
    expect(cancelBlock).toContain("setFixError(null)");
    expect(cancelBlock).not.toContain("patchPoi");
  });
});
