import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { PoiFeature } from "../lib/api";
import { BottomSheet } from "./BottomSheet";

const here = path.dirname(fileURLToPath(import.meta.url));
const src = fs.readFileSync(path.join(here, "BottomSheet.tsx"), "utf8");
const mapCss = fs.readFileSync(path.join(here, "..", "styles", "map.css"), "utf8");

const poi: PoiFeature = {
  type: "Feature",
  geometry: { type: "Point", coordinates: [14.3571, 49.9942] },
  properties: {
    id: 1,
    slug: "soutok-vltavy-a-berounky",
    name: "Soutok Vltavy a Berounky",
    category_id: 1,
    category_slug: "soutok",
    source: "osm",
    confidence: "high",
    status: "published",
    description: "Soutok dvou reks",
    metadata: { wikipedia: "https://example.test/wiki" },
  },
} as PoiFeature;

describe("POI bottom sheet", () => {
  it("uses the shared sheet and icon controls", () => {
    expect(src).toContain("Sheet");
    expect(src).toContain("Icon");
    expect(src).toContain("sheet-expand");
    expect(src).toContain("collect-btn");
  });
  it("keeps secondary actions", () => {
    expect(src).toContain("copy");
    expect(src).toContain("mapy");
    expect(src).toContain("share");
  });
});

describe("POI bottom sheet structure", () => {
  it("renders the shared sheet with a clear backdrop over the map", () => {
    const html = renderToStaticMarkup(
      <BottomSheet
        poi={poi}
        onClose={() => undefined}
        userPosition={null}
        isCollected={false}
      />,
    );
    expect(html).toContain('role="dialog"');
    expect(html).toContain("sheet-overlay--clear");
    expect(html).toContain("sheet--bottom");
    expect(html).toContain('data-testid="bottom-sheet"');
    expect(html).toContain('data-testid="collect-btn"');
    expect(html).not.toContain("aria-modal");
  });

  it("renders a close control with the shared icon", () => {
    const html = renderToStaticMarkup(
      <BottomSheet
        poi={poi}
        onClose={() => undefined}
        userPosition={null}
        isCollected={false}
      />,
    );
    expect(html).toContain('aria-label="Zavrit"');
    expect(html).toContain("<svg");
  });

  it("starts in the peek detent and offers an expand control", () => {
    const html = renderToStaticMarkup(
      <BottomSheet
        poi={poi}
        onClose={() => undefined}
        userPosition={null}
        isCollected={false}
      />,
    );
    expect(html).toContain("poi-sheet--peek");
    expect(html).toContain('data-testid="sheet-expand"');
    expect(html).toContain('aria-expanded="false"');
  });

  it("toggles between peek and tall with nextSheetDetent", () => {
    expect(src).toContain("nextSheetDetent");
    expect(src).toContain("sheet-collapse");
    expect(src).toContain("toggleDetent");
    expect(src).toContain("onPointerDown");
    expect(src).toContain("onPointerUp");
  });

  it("keeps collect, copy, map, and share controls with shared icons", () => {
    expect(src).toContain('name="check"');
    expect(src).toContain('name="copy"');
    expect(src).toContain('name="map"');
    expect(src).toContain('name="share"');
    expect(src).toContain('name="chevron-right"');
  });

  it("keeps the metadata disclosure", () => {
    expect(src).toContain("<details");
    expect(src).toContain('t("detail.details")');
  });

  it("renders nothing when no POI is selected", () => {
    const html = renderToStaticMarkup(
      <BottomSheet
        poi={null}
        onClose={() => undefined}
        userPosition={null}
        isCollected={false}
      />,
    );
    expect(html).toBe("");
  });

  it("shows the admin fix-position button only for admins", () => {
    const adminHtml = renderToStaticMarkup(
      <BottomSheet
        poi={poi}
        onClose={() => undefined}
        userPosition={null}
        isCollected={false}
        isAdmin
        onFixPosition={() => undefined}
      />,
    );
    expect(adminHtml).toContain('data-testid="fix-position-btn"');
    expect(adminHtml).toContain("<button");
    expect(adminHtml).not.toContain('href="/admin?movePoi=1#admin-pois"');
    expect(src).toContain("onFixPosition");
    expect(src).toContain('t("detail.fixPosition")');

    const normalHtml = renderToStaticMarkup(
      <BottomSheet
        poi={poi}
        onClose={() => undefined}
        userPosition={null}
        isCollected={false}
        onFixPosition={() => undefined}
      />,
    );
    expect(normalHtml).not.toContain('data-testid="fix-position-btn"');
  });
});

describe("POI bottom sheet collection radius feedback", () => {
  const basePosition = {
    lon: poi.geometry.coordinates[0],
    timestamp: 1718450000000,
    is_mock: false,
    speed_mps: null,
  };
  const farPosition = {
    ...basePosition,
    lat: poi.geometry.coordinates[1] + 0.01,
    accuracy: 5,
  };
  // 70 m north of the POI: outside the 50 m token radius, but inside the
  // server's 50 + min(accuracy, 30) allowance when accuracy is 30 m.
  const midPosition = {
    ...basePosition,
    lat: poi.geometry.coordinates[1] + 70 / 111195,
    accuracy: 30,
  };
  const midPositionLowAccuracy = { ...midPosition, accuracy: 5 };

  function collectButton(html: string): string {
    return html.match(/<button[^>]*data-testid="collect-btn"[^>]*>/)?.[0] ?? "";
  }

  it("shows a prominent warning and disables collect outside the radius", () => {
    const html = renderToStaticMarkup(
      <BottomSheet
        poi={poi}
        onClose={() => undefined}
        userPosition={farPosition}
        isCollected={false}
      />,
    );
    expect(html).toContain('data-testid="collect-distance-warning"');
    expect(html).toContain('role="alert"');
    expect(collectButton(html)).toContain("disabled");
  });

  it("keeps collect enabled and hides the warning inside the radius plus accuracy allowance", () => {
    const html = renderToStaticMarkup(
      <BottomSheet
        poi={poi}
        onClose={() => undefined}
        userPosition={midPosition}
        isCollected={false}
      />,
    );
    expect(html).not.toContain('data-testid="collect-distance-warning"');
    expect(collectButton(html)).not.toContain("disabled");
  });

  it("disables collect when distance exceeds radius plus the capped accuracy allowance", () => {
    const html = renderToStaticMarkup(
      <BottomSheet
        poi={poi}
        onClose={() => undefined}
        userPosition={midPositionLowAccuracy}
        isCollected={false}
      />,
    );
    expect(html).toContain('data-testid="collect-distance-warning"');
    expect(collectButton(html)).toContain("disabled");
  });

  it("places collect feedback directly below the collect button with error styling", () => {
    const collectIdx = src.indexOf('data-testid="collect-btn"');
    const statusIdx = src.indexOf('data-testid="collect-status"');
    const secondaryIdx = src.indexOf("poi-sheet__secondary");
    expect(collectIdx).toBeGreaterThan(-1);
    expect(statusIdx).toBeGreaterThan(collectIdx);
    expect(statusIdx).toBeLessThan(secondaryIdx);
    expect(mapCss).toContain(".collect-status {");
    expect(mapCss).toContain(".collect-status--error {");
    expect(mapCss).toContain("var(--color-danger)");
  });
});
