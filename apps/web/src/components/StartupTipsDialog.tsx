import { useI18n } from "../i18n/LanguageContext";
import { Sheet } from "./Sheet";

export type StartupTipsDialogProps = {
  open: boolean;
  onClose: () => void;
  showOnStartup: boolean;
  onShowOnStartupChange: (enabled: boolean) => void;
  saving?: boolean;
};

const TIP_KEYS = [
  ["tips.rotateTitle", "tips.rotateBody"],
  ["tips.measureTitle", "tips.measureBody"],
  ["tips.locateTitle", "tips.locateBody"],
  ["tips.navigateTitle", "tips.navigateBody"],
  ["tips.collectTitle", "tips.collectBody"],
] as const;

/** Scrollable onboarding tips shown once on map startup. */
export function StartupTipsDialog({
  open,
  onClose,
  showOnStartup,
  onShowOnStartupChange,
  saving = false,
}: StartupTipsDialogProps) {
  const { t } = useI18n();

  return (
    <Sheet
      title={t("tips.title")}
      open={open}
      onClose={onClose}
      side="bottom"
      className="sheet--narrow tips-sheet"
    >
      <div className="tips-dialog" data-testid="startup-tips-dialog">
        <ul className="tips-list">
          {TIP_KEYS.map(([titleKey, bodyKey]) => (
            <li key={titleKey} className="tips-item">
              <h3 className="tips-item__title">{t(titleKey)}</h3>
              <p className="tips-item__body">{t(bodyKey)}</p>
            </li>
          ))}
        </ul>
        <label className="tips-check">
          <input
            type="checkbox"
            checked={!showOnStartup}
            disabled={saving}
            onChange={(event) => onShowOnStartupChange(!event.target.checked)}
            data-testid="tips-dont-show"
          />
          <span>{t("tips.dontShow")}</span>
        </label>
        <button
          type="button"
          className="btn btn--primary tips-done"
          onClick={onClose}
          data-testid="tips-done"
        >
          {t("tips.close")}
        </button>
      </div>
    </Sheet>
  );
}
