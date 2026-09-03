import { Routes, Route, Link } from "react-router-dom";
import { MapPage } from "./routes/MapPage";
import { ProfilePage } from "./routes/ProfilePage";
import { AdminPage } from "./routes/AdminPage";

function AboutPlaceholder() {
  return (
    <div style={{ padding: 24, maxWidth: 720, margin: "0 auto" }}>
      <h1>About su-tu</h1>
      <p>
        su-tu - <em>jsem tu</em>. Czech sibling to hory.app for collecting soutoky and prameny (§1 Goals).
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
      <Route path="/profile" element={<ProfilePage />} />
      <Route path="/about" element={<AboutPlaceholder />} />
      <Route path="/admin" element={<AdminPage />} />
    </Routes>
  );
}
