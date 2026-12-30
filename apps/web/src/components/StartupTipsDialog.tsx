import { useEffect, useState } from "react";
import { moveTipIndex, tipCounter } from "@su-tu/shared";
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
  const [current, setCurrent] = useState(0);
  useEffect(() => {
    if (open) setCurrent(0);
  }, [open]);
  const [titleKey, bodyKey] = TIP_KEYS[current] ?? TIP_KEYS[0];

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
          <li key={titleKey} className="tips-item">
            <h3 className="tips-item__title">{t(titleKey)}</h3>
            <p className="tips-item__body">{t(bodyKey)}</p>
          </li>
        </ul>
        <div className="tips-nav">
          <button
            type="button"
            className="tips-nav__btn"
            onClick={() => setCurrent((index) => moveTipIndex(index, -1, TIP_KEYS.length))}
            disabled={current === 0}
            aria-label={t("tips.prev")}
            data-testid="tips-prev"
          >
            ←
          </button>
          <span className="tips-nav__counter" data-testid="tips-counter">
            {tipCounter(current, TIP_KEYS.length)}
          </span>
          <button
            type="button"
            className="tips-nav__btn"
            onClick={() => setCurrent((index) => moveTipIndex(index, 1, TIP_KEYS.length))}
            disabled={current === TIP_KEYS.length - 1}
            aria-label={t("tips.next")}
            data-testid="tips-next"
          >
            →
          </button>
        </div>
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
