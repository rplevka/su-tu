# su-tu web

Vite React + MapLibre GL (§9.2, §10).

```bash
pnpm install --frozen-lockfile
pnpm dev # -> http://localhost:5173
```

Map: vector tiles (PMTiles/MapTiler) + POI GeoJSON `GET /pois?bbox=` clustered client-side (§10).
State: TanStack Query + URL query params (shareable filter links).
