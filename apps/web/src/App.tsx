import { Routes, Route, Link } from "react-router-dom";
import { MapPage } from "./routes/MapPage";

function ProfilePlaceholder() {
  return (
    <div style={{ padding: 24, maxWidth: 720, margin: "0 auto" }}>
      <h1>Profile</h1>
      <p>Stats per §13.1 Users — upcoming slice (Option B).</p>
      <p>
        <Link to="/">← Back to map</Link>
      </p>
    </div>
  );
}

function AboutPlaceholder() {
  return (
    <div style={{ padding: 24, maxWidth: 720, margin: "0 auto" }}>
      <h1>About su-tu</h1>
      <p>
        su-tu — <em>jsem tu</em>. Czech sibling to hory.app for collecting soutoky and prameny (§1 Goals).
      </p>
      <p>
        Map tiles © OpenStreetMap contributors. POIs © OSM (ODbL) + DIBAVOD + ČGS.
      </p>
      <ul>
        <li>
          API docs: <a href="http://localhost:8000/docs">localhost:8000/docs</a>
        </li>
        <li>
          Health: <a href="http://localhost:8000/api/v1/health">/api/v1/health</a>
        </li>
      </ul>
      <p>
        <Link to="/">← Back to map</Link>
      </p>
    </div>
  );
}

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<MapPage />} />
      <Route path="/profile" element={<ProfilePlaceholder />} />
      <Route path="/about" element={<AboutPlaceholder />} />
    </Routes>
  );
}
