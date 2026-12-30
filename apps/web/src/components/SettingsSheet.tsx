import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useI18n } from "../i18n/LanguageContext";
import { SOUTOK_LOGO_SVG } from "../assets/soutokLogo";
import { Sheet } from "./Sheet";
import { ChangelogDialog } from "./ChangelogDialog";

type SettingsSheetProps = {
  open: boolean;
  onClose: () => void;
  authed: boolean;
  isAdmin: boolean;
  showTipsOnStartup: boolean;
  tipsSaving?: boolean;
  tipsError?: boolean;
  onShowTipsOnStartupChange: (enabled: boolean) => void;
};

/**
 * Settings sheet: account and about links, admin link for admins,
 * startup tips preference, attribution and the app version.
 * Language lives on the profile page.
 */
export function SettingsSheet({
  open,
  onClose,
  authed,
  isAdmin,
  showTipsOnStartup,
  tipsSaving = false,
  tipsError = false,
  onShowTipsOnStartupChange,
}: SettingsSheetProps) {
  const { t } = useI18n();
  const [changelogOpen, setChangelogOpen] = useState(false);
  useEffect(() => {
    if (!open) setChangelogOpen(false);
  }, [open]);

  return (
    <>
      <Sheet
        title={t("settings.title")}
        open={open && !changelogOpen}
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

        <div className="settings-sheet__section">
          <p className="settings-sheet__label">{t("settings.preferences")}</p>
          <label className="settings-preference">
            <input
              type="checkbox"
              checked={showTipsOnStartup}
              disabled={tipsSaving}
              onChange={(event) => onShowTipsOnStartupChange(event.target.checked)}
              data-testid="settings-show-tips"
            />
            <span>{t("settings.showTips")}</span>
          </label>
          {tipsError && (
            <div
              className="profile-error"
              data-testid="settings-preference-error"
              role="alert"
            >
              {t("error.saveFailed")}
            </div>
          )}
        </div>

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

        <button
          type="button"
          className="settings-sheet__link settings-sheet__changelog"
          onClick={() => setChangelogOpen(true)}
          data-testid="settings-changelog"
        >
          {t("settings.changelog")}
        </button>

        <p className="settings-sheet__meta">{t("settings.attribution")}</p>
        <p className="settings-sheet__version" data-testid="settings-version">
          {t("settings.version")} 0.1.0
        </p>
      </div>
      </Sheet>
      <ChangelogDialog
        open={open && changelogOpen}
        onClose={() => setChangelogOpen(false)}
      />
    </>
  );
}
