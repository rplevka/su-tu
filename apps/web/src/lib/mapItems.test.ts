import { describe, expect, it } from "vitest";
import type { PoiFeature, PoiMapResponse } from "./api";
import { mapResponseToItems, resolveSelectedPoi } from "./mapItems";

const poi: PoiFeature = {
  type: "Feature",
  geometry: { type: "Point", coordinates: [14.42, 50.08] },
  properties: {
    id: 1,
    slug: null,
    name: "Soutok Vltavy a Sazavy",
    category_id: 1,
    category_slug: "soutok",
    source: "manual",
    confidence: "high",
    status: "published",
    metadata: {},
  },
};

describe("map items", () => {
  it("maps clusters and points", () => {
    const clusters: PoiMapResponse = {
      type: "FeatureCollection",
      mode: "clusters",
      total: 7,
      bbox: "12,48,19,51",
      zoom: 7,
      truncated: false,
      features: [
        {
          type: "Feature",
          geometry: { type: "Point", coordinates: [14.4, 50] },
          properties: { cell_id: "1:2", cluster: true, count: 7, category_counts: { soutok: 7 } },
        },
      ],
    };
    expect(mapResponseToItems(clusters)).toEqual([
      {
        kind: "cluster",
        id: "1:2",
        lon: 14.4,
        lat: 50,
        count: 7,
        categoryCounts: { soutok: 7 },
      },
    ]);

    const points: PoiMapResponse = {
      type: "FeatureCollection",
      mode: "points",
      total: 1,
      bbox: "14,49,15,50",
      zoom: 15,
      truncated: false,
      features: [poi],
    };
    expect(mapResponseToItems(points)).toEqual([{ kind: "poi", feature: poi }]);
  });

  it("resolves a deep-link POI from items or a fetched feature", () => {
    expect(resolveSelectedPoi(1, [{ kind: "poi", feature: poi }], null)).toBe(poi);
    expect(resolveSelectedPoi(2, [], poi)).toBe(poi);
    expect(resolveSelectedPoi(3, [], null)).toBe(null);
    expect(resolveSelectedPoi(null, [{ kind: "poi", feature: poi }], null)).toBe(null);
  });
});
