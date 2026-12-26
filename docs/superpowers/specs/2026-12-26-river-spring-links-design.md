# River Spring Links Design

## Intent

From a confluence dialog, let users jump to the spring POI of either river when that spring exists in the database.

## Behaviour

- New public endpoint `GET /api/v1/pois/{poi_id}/river-springs`.
- Only published `pramen` POIs from the database are candidates.
- Match river names in `metadata.river_a` and `metadata.river_b` against normalized spring names using exact names and common Czech/Slovak genitive forms, with prefixes `pramen `, `pramen reky `, and `pramen rieky `.
- Return one best spring per matched river, preferring same country, higher confidence, then closest to the confluence.
- Confluence dialog shows a link/button for each matched river, labelled with the spring name.
- Clicking selects the spring, zooms the map to it, opens its dialog, and updates `?poi=`.
- Web and mobile share the same API contract.
- No match means no link section.

## Non-Goals

- No external geocoding or river registry.
- No matching by arbitrary substring or stem that could confuse tributaries.
