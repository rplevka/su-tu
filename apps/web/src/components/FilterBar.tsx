import { useI18n } from "../i18n/LanguageContext";
import type { CollectedFilter } from "../lib/api";

export type { CollectedFilter };

type FilterBarProps = {
  category: string | null; // soutok | pramen | null (all)
  collected: CollectedFilter;
  search: string;
  onCategoryChange: (c: string | null) => void;
  onCollectedChange: (v: CollectedFilter) => void;
  onSearchChange: (s: string) => void;
  total: number;
  visibleCount: number;
  isAuthed: boolean;
};

export function FilterBar({
  category,
  collected,
  search,
  onCategoryChange,
  onCollectedChange,
  onSearchChange,
  total,
  visibleCount,
  isAuthed,
}: FilterBarProps) {
  const { t } = useI18n();
  // share map state - URL sync handled by parent via callbacks
  const handleShare = async () => {
    const url = window.location.href;
    try {
      if (navigator.share) {
        await navigator.share({ title: "su-tu map", url });
      } else if (navigator.clipboard) {
        await navigator.clipboard.writeText(url);
        alert(t("filter.linkCopied"));
      } else {
        window.prompt(t("common.copyLink"), url);
      }
    } catch {
      // ignore
    }
  };

  return (
    <div className="filter-bar" data-testid="filter-bar">
      <div className="filter-bar__row">
        <div className="filter-chips" role="group" aria-label={t("filter.category")}>
          <button
            className={`chip ${!category ? "chip--active" : ""}`}
            onClick={() => onCategoryChange(null)}
            data-testid="chip-all"
          >
            {t("filter.all")}
          </button>
          <button
            className={`chip ${category === "soutok" ? "chip--active" : ""}`}
            onClick={() => onCategoryChange(category === "soutok" ? null : "soutok")}
            data-testid="chip-soutok"
          >
            {t("filter.soutok")}
          </button>
          <button
            className={`chip ${category === "pramen" ? "chip--active" : ""}`}
            onClick={() => onCategoryChange(category === "pramen" ? null : "pramen")}
            data-testid="chip-pramen"
          >
            {t("filter.pramen")}
          </button>
        </div>

        <div className="filter-chips" role="group" aria-label={t("filter.collectedGroup")}>
          <button
            className={`chip chip--small ${collected === "all" ? "chip--active" : ""}`}
            onClick={() => onCollectedChange("all")}
          >
            {t("filter.all")}
          </button>
          <button
            className={`chip chip--small ${collected === "collected" ? "chip--active" : ""}`}
            onClick={() => onCollectedChange("collected")}
            title={isAuthed ? "" : t("filter.loginTitle")}
          >
            {t("filter.collected")}
          </button>
          <button
            className={`chip chip--small ${collected === "not_collected" ? "chip--active" : ""}`}
            onClick={() => onCollectedChange("not_collected")}
            title={isAuthed ? "" : t("filter.loginTitle")}
          >
            {t("filter.notCollected")}
          </button>
        </div>
      </div>

      <div className="filter-bar__row">
        <input
          className="filter-search"
          type="search"
          placeholder={t("filter.searchPlaceholder")}
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
          data-testid="filter-search"
        />
        <button className="btn btn--ghost btn--small" onClick={handleShare}>
          {t("filter.shareMap")}
        </button>
        <span className="filter-count" data-testid="filter-count">
          {visibleCount} / {total}
        </span>
      </div>

      {!isAuthed && collected !== "all" && (
        <div className="filter-hint">{t("filter.loginHint")}</div>
      )}
    </div>
  );
}
