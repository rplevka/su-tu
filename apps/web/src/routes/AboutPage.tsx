import { Link } from "react-router-dom";
import { SOUTOK_LOGO_SVG } from "../assets/soutokLogo";
import { LanguageToggle, useI18n } from "../i18n/LanguageContext";
import { Icon } from "../components/Icon";

const APP_VERSION = "0.1.0";

function getApiBase(): string {
  // Same resolution as lib/api: VITE_API_URL when set, /api/v1 behind nginx.
  const envUrl = (import.meta as unknown as { env: Record<string, string | undefined> })
    .env?.VITE_API_URL as string | undefined;
  const base = envUrl && envUrl.length > 0 ? envUrl : "/api/v1";
  return base.replace(/\/$/, "");
}

function docsHref(apiBase: string): string {
  return apiBase.replace(/\/api\/v1$/, "") + "/docs";
}

export function AboutPage() {
  const { t } = useI18n();
  const apiBase = getApiBase();

  return (
    <div className="about-page" data-testid="about-page">
      <div className="about-screen">
        <header className="about-topbar">
          <Link
            to="/"
            className="icon-button about-back"
            data-testid="about-back"
            aria-label={t("nav.backToMap")}
            title={t("nav.backToMap")}
          >
            <Icon name="arrow-left" />
          </Link>
          <h1 className="about-topbar__title">{t("app.aboutTitle")}</h1>
          <LanguageToggle />
        </header>

        <section className="about-card about-identity" data-testid="about-brand">
          <div
            className="about-brand"
            aria-hidden="true"
            dangerouslySetInnerHTML={{ __html: SOUTOK_LOGO_SVG }}
          />
          <div className="about-identity__body">
            <p className="about-name">su-tu</p>
            <p className="about-tagline">{t("app.tagline")}</p>
          </div>
        </section>

        <section className="about-card">
          <h2 className="about-card__title">{t("app.aboutTitle")}</h2>
          <p className="about-text">{t("app.aboutDesc")}</p>
        </section>

        <section className="about-card">
          <h2 className="about-card__title">{t("app.apiDocs")}</h2>
          <nav className="about-links" aria-label={t("app.apiDocs")}>
            <a
              className="about-link"
              href={docsHref(apiBase)}
              target="_blank"
              rel="noreferrer"
              data-testid="about-docs"
            >
              <span className="about-link__label">OpenAPI</span>
              <span className="about-link__value">{docsHref(apiBase)}</span>
            </a>
            <a
              className="about-link"
              href={`${apiBase}/health`}
              target="_blank"
              rel="noreferrer"
              data-testid="about-health"
            >
              <span className="about-link__label">{t("app.health")}</span>
              <span className="about-link__value">{`${apiBase}/health`}</span>
            </a>
          </nav>
        </section>

        <section className="about-card" data-testid="about-credits">
          <h2 className="about-card__title">{t("settings.attribution")}</h2>
          <p className="about-text">{t("app.tilesCredit")}</p>
        </section>

        <footer className="about-footer">
          <Link to="/" className="about-footer__link" data-testid="about-back-bottom">
            <Icon name="arrow-left" size={18} />
            {t("nav.backToMap")}
          </Link>
          <span className="about-footer__version" data-testid="about-version">
            {t("settings.version")} {APP_VERSION}
          </span>
        </footer>
      </div>
    </div>
  );
}
