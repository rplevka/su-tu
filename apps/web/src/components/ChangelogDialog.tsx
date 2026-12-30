import { useI18n } from "../i18n/LanguageContext";
import { Sheet } from "./Sheet";

const CHANGELOG_KEYS = [
  "changelog.tips",
  "changelog.rotation",
  "changelog.measure",
  "changelog.locate",
  "changelog.achievements",
  "changelog.offline",
] as const;

export type ChangelogDialogProps = {
  open: boolean;
  onClose: () => void;
};

/** Localized release notes shown from the settings sheet. */
export function ChangelogDialog({ open, onClose }: ChangelogDialogProps) {
  const { t } = useI18n();

  return (
    <Sheet
      title={t("changelog.title")}
      open={open}
      onClose={onClose}
      side="bottom"
      className="sheet--narrow changelog-sheet"
    >
      <div className="changelog" data-testid="changelog-dialog">
        <div className="changelog__meta">
          <strong>{t("changelog.version", { version: "0.1.0" })}</strong>
          <span>{t("changelog.releaseDate")}</span>
        </div>
        <ul className="changelog__list">
          {CHANGELOG_KEYS.map((key) => (
            <li key={key}>{t(key)}</li>
          ))}
        </ul>
      </div>
    </Sheet>
  );
}
