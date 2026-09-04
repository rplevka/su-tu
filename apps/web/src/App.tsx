import { Routes, Route, Link } from "react-router-dom";
import { MapPage } from "./routes/MapPage";
import { ProfilePage } from "./routes/ProfilePage";
import { AdminPage } from "./routes/AdminPage";
import { LanguageToggle, useI18n } from "./i18n/LanguageContext";

function AboutPlaceholder() {
  const { t } = useI18n();
  return (
    <div style={{ padding: 24, maxWidth: 720, margin: "0 auto" }}>
      <h1>{t("app.aboutTitle")}</h1>
      <p>{t("app.aboutDesc")}</p>
      <p>{t("app.tilesCredit")}</p>
      <ul>
        <li>
          {t("app.apiDocs")}{" "}
          <a href="http://localhost:8000/docs">localhost:8000/docs</a>
        </li>
        <li>
          {t("app.health")}{" "}
          <a href="http://localhost:8000/api/v1/health">/api/v1/health</a>
        </li>
      </ul>
      <p>
        <Link to="/">← {t("nav.backToMap")}</Link>
      </p>
      <LanguageToggle />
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
