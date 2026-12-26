import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi, afterEach } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { PoiFeature } from "../lib/api";
import { fetchRiverSprings } from "../lib/api";
import { RiverSpringLinks } from "./RiverSpringLinks";

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (relative: string) => fs.readFileSync(path.join(here, relative), "utf8");

const spring: PoiFeature = {
  type: "Feature",
  geometry: { type: "Point", coordinates: [13.5613, 48.9746] },
  properties: {
    id: 4,
    slug: "pramen-vltava",
    name: "Pramen Vltavy",
    category_id: 2,
    category_slug: "pramen",
    source: "osm",
    confidence: "high",
    status: "published",
    metadata: { country: "CZ" },
  },
  id: 4,
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("river spring links", () => {
  it("renders a link for each DB spring match", () => {
    const html = renderToStaticMarkup(
      <RiverSpringLinks
        springs={[{ river: "Vltava", spring }]}
        onOpenSpring={() => undefined}
      />,
    );
    expect(html).toContain('data-testid="river-spring-links"');
    expect(html).toContain('data-testid="river-spring-4"');
    expect(html).toContain("Pramen Vltavy");
    expect(html).toContain("Přejít na Pramen Vltavy");
  });

  it("renders nothing when there is no matching spring", () => {
    const html = renderToStaticMarkup(
      <RiverSpringLinks springs={[]} onOpenSpring={() => undefined} />,
    );
    expect(html).toBe("");
  });

  it("fetches river springs from the POI endpoint", async () => {
    const fetchMock = vi.fn(async (url: unknown) => {
      expect(String(url)).toContain("/pois/1/river-springs");
      return new Response(JSON.stringify({ items: [{ river: "Vltava", spring }] }), {
        status: 200,
      });
    });
    vi.stubGlobal("fetch", fetchMock);
    const items = await fetchRiverSprings(1);
    expect(items).toHaveLength(1);
    expect(items[0].river).toBe("Vltava");
    expect(items[0].spring.properties.name).toBe("Pramen Vltavy");
  });

  it("wires the confluence dialog and map focus", () => {
    const bottomSheet = read("./BottomSheet.tsx");
    const riverLinks = read("./RiverSpringLinks.tsx");
    const mapPage = read("../routes/MapPage.tsx");
    const mapView = read("./MapView.tsx");
    expect(bottomSheet).toContain("fetchRiverSprings");
    expect(bottomSheet).toContain("RiverSpringLinks");
    expect(bottomSheet).toContain("onOpenSpring");
    expect(riverLinks).toContain("onOpenSpring?.(spring)");
    expect(mapPage).toContain("handleOpenSpring");
    expect(mapPage).toContain("onOpenSpring={handleOpenSpring}");
    expect(mapPage).toContain("focusPoi={focusPoi}");
    expect(mapPage).toContain("mapPois");
    expect(mapView).toContain("focusPoi");
    expect(mapView).toContain("map.flyTo");
  });
});
