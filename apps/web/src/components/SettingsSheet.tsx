import { Link } from "react-router-dom";
import type { Locale } from "@su-tu/shared";
import { useI18n } from "../i18n/LanguageContext";
import { SOUTOK_LOGO_SVG } from "../assets/soutokLogo";
import { Sheet } from "./Sheet";

type SettingsSheetProps = {
  open: boolean;
  onClose: () => void;
  authed: boolean;
  isAdmin: boolean;
  locale: Locale;
  onLocaleChange: (locale: Locale) => void;
};

/**
 * Settings sheet: language, account and about links, admin link for admins,
 * attribution and the app version. Data and routes stay unchanged.
 */
export function SettingsSheet({
  open,
  onClose,
  authed,
  isAdmin,
  locale,
  onLocaleChange,
}: SettingsSheetProps) {
  const { t } = useI18n();

  return (
    <Sheet
      title={t("settings.title")}
      open={open}
      onClose={onClose}
      side="bottom"
      className="sheet--narrow"
    >
      <div className="settings-sheet" data-testid="settings-sheet">
        <div
          className="settings-sheet__brand"
          aria-hidden="true"
          dangerouslySetInnerHTML={{ __html: SOUTOK_LOGO_SVG }}
        />

        <section className="settings-sheet__section">
          <h3 className="settings-sheet__label">{t("settings.language")}</h3>
          <div
            className="settings-sheet__row"
            role="group"
            aria-label={t("settings.language")}
          >
            <button
              type="button"
              className={`chip chip--small ${locale === "cs" ? "chip--active" : ""}`}
              aria-pressed={locale === "cs"}
              onClick={() => onLocaleChange("cs")}
              data-testid="settings-lang-cs"
            >
              CS
            </button>
            <button
              type="button"
              className={`chip chip--small ${locale === "en" ? "chip--active" : ""}`}
              aria-pressed={locale === "en"}
              onClick={() => onLocaleChange("en")}
              data-testid="settings-lang-en"
            >
              EN
            </button>
          </div>
        </section>

        <nav className="settings-sheet__links" aria-label={t("settings.title")}>
          <Link
            to="/profile"
            className="settings-sheet__link"
            onClick={onClose}
            data-testid="settings-profile"
          >
            {authed ? t("nav.profile") : t("nav.login")}
          </Link>
          <Link
            to="/leaderboard"
            className="settings-sheet__link"
            onClick={onClose}
            data-testid="settings-leaderboard"
          >
            {t("nav.leaderboard")}
          </Link>
          <Link
            to="/rules"
            className="settings-sheet__link"
            onClick={onClose}
            data-testid="settings-rules"
          >
            {t("nav.rules")}
          </Link>
          <Link to="/about" className="settings-sheet__link" onClick={onClose}>
            {t("nav.about")}
          </Link>
          {isAdmin && (
            <Link
              to="/admin"
              className="settings-sheet__link"
              onClick={onClose}
              data-testid="settings-admin"
            >
              {t("admin.title")}
            </Link>
          )}
        </nav>

        <p className="settings-sheet__meta">{t("settings.attribution")}</p>
        <p className="settings-sheet__version">
          {t("settings.version")} 0.1.0
        </p>
      </div>
    </Sheet>
  );
}
