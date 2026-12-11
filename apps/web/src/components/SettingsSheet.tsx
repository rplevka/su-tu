import { Link } from "react-router-dom";
import { useI18n } from "../i18n/LanguageContext";
import { SOUTOK_LOGO_SVG } from "../assets/soutokLogo";
import { Sheet } from "./Sheet";

type SettingsSheetProps = {
  open: boolean;
  onClose: () => void;
  authed: boolean;
  isAdmin: boolean;
};

/**
 * Settings sheet: account and about links, admin link for admins,
 * attribution and the app version. Language lives on the profile page.
 */
export function SettingsSheet({ open, onClose, authed, isAdmin }: SettingsSheetProps) {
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
