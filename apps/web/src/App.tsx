import { Routes, Route } from "react-router-dom";
import { MapPage } from "./routes/MapPage";
import { ProfilePage } from "./routes/ProfilePage";
import { AboutPage } from "./routes/AboutPage";
import { AdminPage } from "./routes/AdminPage";

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<MapPage />} />
      <Route path="/profile" element={<ProfilePage />} />
      <Route path="/about" element={<AboutPage />} />
      <Route path="/admin" element={<AdminPage />} />
    </Routes>
  );
}
