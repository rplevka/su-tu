# su-tu ETL

Ingestion CLI per design section 6 (Data Sourcing & Ingestion).

## ETL spike - real confluences (section 6.2)

Spike proving 10 real soutoky from DIBAVOD A02 + OSM via
`etl/spike_real_confluences.py` into `etl/fixtures/real_confluences_10.json`
(validated with `uv run python -m etl.ingest --dry-run --fixture etl/fixtures/real_confluences_10.json`).

Sources (manual download, bytes never committed):

- DIBAVOD A02 vodni toky jemne useky (VUV TGM,
  https://www.dibavod.cz/27/struktura-dibavod.html), object A02 74.92 MB SHP
  ZIP, fields NAZ_TOK/TOK_ID/UTOKJ_ID/UTOKJN_ID, referenced 2026-09-04.
  Free for non-commercial with attribution - verify current terms before
  automating. SHP bytes stay in /tmp, never committed. For this spike the
  geometry comes from the Overpass fallback; dibavod=true means expected in
  A02 per structure plus HEIS viewer, to be verified by a full A02 parse in
  Phase 2.
- Geofabrik Czechia regions
  (https://download.geofabrik.de/europe/czech-republic.html), single kraj PBF
  (e.g. jihomoravsky-latest.osm.pbf) stays the Phase 2 vehicle, ODbL. Not
  downloaded in this spike - Overpass was sufficient.
- Overpass fallback query 2026-09-04, bbox 48.9,16.0,49.6,17.0,
  `way["waterway"="river"]["name"]`, endpoint
  https://overpass-api.de/api/interpreter, ODbL. Returned 94 ways, 10
  intersections via shapely (1 m tolerance), deduped within 100 m.
- Dry-run result: 10 kept / 1 deduped / 0 filtered from 11 raw,
  high=4 medium=5 low=1 review_required=1.

Method: axes intersection within 1 m tolerance, OSM name attach from
intersecting way tags, Strahler stubbed (5 merged / 3 single with names / 1
low), no DEM snapping. launch_volume.py untouched.

Pinning convention (2026-09-04): soutok pins sit on the visitable tip of
the land wedge between the two rivers, not the mid-water centerline
crossing (`find_wedge_tip` in `spike_real_confluences.py`: nearest
water-land boundary vertex to the crossing inside the upstream wedge
sector, from OSM `natural=water` + `water=river` polygons). Applied to
Melnik Labe+Vltava: seed coordinate 14.47450,50.34890 (bank, 155 m off)
replaced by derived wedge tip 14.47523,50.34699 (85 m ESE of the
14.47436,50.34751 centerline crossing, on the water boundary). Small-river
pins keep their crossing coordinates (tip and crossing differ by meters).
