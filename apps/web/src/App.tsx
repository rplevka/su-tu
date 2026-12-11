import { Routes, Route } from "react-router-dom";
import { isAuthenticated } from "./lib/api";
import { MapPage } from "./routes/MapPage";
import { ProfilePage } from "./routes/ProfilePage";
import { AdminPage } from "./routes/AdminPage";
import { RegisterPage } from "./routes/RegisterPage";
import { LeaderboardPage } from "./routes/LeaderboardPage";
import { RulesPage } from "./routes/RulesPage";
import { AboutPage } from "./routes/AboutPage";
import { LandingPage } from "./routes/LandingPage";

function HomeRoute() {
  return isAuthenticated() ? <MapPage /> : <LandingPage />;
}

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<HomeRoute />} />
      <Route path="/profile" element={<ProfilePage />} />
      <Route path="/register" element={<RegisterPage />} />
      <Route path="/leaderboard" element={<LeaderboardPage />} />
      <Route path="/rules" element={<RulesPage />} />
      <Route path="/about" element={<AboutPage />} />
      <Route path="/admin" element={<AdminPage />} />
    </Routes>
  );
}
