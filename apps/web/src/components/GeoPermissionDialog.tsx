import { useI18n } from "../i18n/LanguageContext";
import { Sheet } from "./Sheet";

export type GeoPermissionDialogProps = {
  open: boolean;
  onRetry: () => void;
  onClose: () => void;
};

/** Browser geolocation guidance shown on first visit or denied/unavailable location. */
export function GeoPermissionDialog({ open, onRetry, onClose }: GeoPermissionDialogProps) {
  const { t } = useI18n();
  return (
    <Sheet
      title={t("permissions.location")}
      open={open}
      onClose={onClose}
      side="bottom"
      className="sheet--narrow geo-permission-sheet"
    >
      <div className="geo-permission-dialog" data-testid="geo-permission-dialog">
        <p className="geo-permission-reason">{t("geo.rationale")}</p>
        <div className="geo-permission-actions">
          <button
            type="button"
            className="btn btn--ghost btn--small"
            onClick={onClose}
            data-testid="geo-permission-close"
          >
            {t("permissions.notNow")}
          </button>
          <button
            type="button"
            className="btn btn--primary btn--small"
            onClick={onRetry}
            data-testid="geo-permission-retry"
          >
            {t("common.retry")}
          </button>
        </div>
      </div>
    </Sheet>
  );
}
