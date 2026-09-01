import { Routes, Route, Link } from "react-router-dom";

// Scaffolding — replace with Map + POI detail bottom sheet per §9.2
// Map home: vector base + POI GeoJSON source (clustered) via MapLibre (§10).
// State: TanStack Query + URL query params for filters.

function Placeholder() {
  return (
    <div style={{ padding: 24, maxWidth: 720, margin: "0 auto" }}>
      <h1>su-tu — jsem tu</h1>
      <p>
        Czech sibling to hory.app for collecting <em>soutoky</em> and <em>prameny</em> (§1 Goals).
      </p>
      <p>
        Scaffold — future sessions will add: MapLibre map, POI GeoJSON layer, clustering
        (supercluster), filter chips, bottom sheet, locate-me, profile/stats.
      </p>
      <ul>
        <li>
          API docs: <a href="http://localhost:8000/docs">localhost:8000/docs</a>
        </li>
        <li>
          Health: <a href="http://localhost:8000/api/v1/health">/api/v1/health</a>
        </li>
      </ul>
      <nav style={{ display: "flex", gap: 12, marginTop: 16 }}>
        <Link to="/">Map</Link>
        <Link to="/profile">Profile</Link>
        <Link to="/about">About</Link>
      </nav>
      <p style={{ color: "#64748b", marginTop: 24 }}>
        See <code>docs/design.md §9.2</code> for web spec.
      </p>
    </div>
  );
}

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<Placeholder />} />
      <Route path="/profile" element={<Placeholder />} />
      <Route path="/about" element={<Placeholder />} />
    </Routes>
  );
}
