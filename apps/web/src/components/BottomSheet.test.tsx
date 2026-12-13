import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { PoiFeature } from "../lib/api";
import { BottomSheet } from "./BottomSheet";

const here = path.dirname(fileURLToPath(import.meta.url));
const src = fs.readFileSync(path.join(here, "BottomSheet.tsx"), "utf8");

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
});
