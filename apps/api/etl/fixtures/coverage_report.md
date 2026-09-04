# Full-CZ soutok coverage report (section 22 Q9)

Source: dibavod-A02-2026-04-06+osm-2026-09-03 generated 2026-09-04T17:40:14.779563+00:00
Inputs: A02 A02_Vodni_tok_JU.shp, PBF czech-republic.osm.pbf

Method (5 lines):
- A02 jemne useky in EPSG:5514, STRtree 1 m endpoint-involved crossings.
- Watercourse adjacency Strahler with deterministic cycle cap.
- OSM name-set enrichment, DIBAVOD NAZ_TOK canonical.
- Pin chain tip, crossing, mouth, culvert; DEM deferred.
- 100 m dedup keeping order then confidence; CZ bbox enforced.

By pin rule:
- tip: 0 (Melnik recomputation with a single merged water polygon landed
  in-water and was rejected on map check 2026-09-04; the verified spike tip
  stays published via the seed row dibavod:soutok:labe-vltava-melnik)
- crossing: 7385
- mouth: 0
- culvert: 0

Polygon coverage: full 3 partial 473 none 6909 (93.5 percent lacking).

Q9 answers:
- fraction lacking polygons: 0.9355
- mouth rule hits: 0
- culvert rule hits: 0

DEM deferred: every row has dem_snapped=false (see section 21).

Next: dry-run the fixture through ingest then apply to staging.
  uv run python -m etl.ingest --dry-run \
    --fixture etl/fixtures/real_confluences_cz.json
