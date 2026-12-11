import type { Category } from "../lib/api";
import { useI18n } from "../i18n/LanguageContext";
import { Icon } from "./Icon";
import { Sheet } from "./Sheet";

export type CollectedFilter = "all" | "collected" | "not_collected";

type FilterSheetProps = {
  open: boolean;
  onClose: () => void;
  categories: Category[];
  category: string | null;
  collected: CollectedFilter;
  search: string;
  total: number;
  visibleCount: number;
  isAuthed: boolean;
  onCategoryChange: (category: string | null) => void;
  onCollectedChange: (collected: CollectedFilter) => void;
  onSearchChange: (search: string) => void;
};

/**
 * Data-driven filter sheet. Category chips follow the enabled category rows
 * from the API, with an "all" chip first. Labels prefer name_en in English
 * and name otherwise. Unknown slugs still render a chip and a marker fallback.
 */
export function FilterSheet({
  open,
  onClose,
  categories,
  category,
  collected,
  search,
  total,
  visibleCount,
  isAuthed,
  onCategoryChange,
  onCollectedChange,
  onSearchChange,
}: FilterSheetProps) {
  const { t, locale } = useI18n();
  const enabled = categories.filter((item) => item.is_enabled);

  const labelFor = (item: Category) =>
    locale === "en" && item.name_en ? item.name_en : item.name;

  return (
    <Sheet
      title={t("filter.title")}
      open={open}
      onClose={onClose}
      side="bottom"
      className="sheet--narrow"
    >
      <div className="filter-sheet" data-testid="filter-sheet">
        <div
          className="filter-sheet__chips"
          role="group"
          aria-label={t("filter.category")}
        >
          <button
            type="button"
            className={`chip ${category == null ? "chip--active" : ""}`}
            aria-pressed={category == null}
            onClick={() => onCategoryChange(null)}
            data-testid="chip-all"
          >
            {t("filter.all")}
          </button>
          {enabled.map((item) => {
            const active = category === item.slug;
            return (
              <button
                key={item.slug}
                type="button"
                className={`chip ${active ? "chip--active" : ""}`}
                aria-pressed={active}
                onClick={() => onCategoryChange(active ? null : item.slug)}
                data-testid={`chip-${item.slug}`}
              >
                {labelFor(item)}
              </button>
            );
          })}
        </div>

        <div
          className="filter-sheet__chips"
          role="group"
          aria-label={t("filter.collectedGroup")}
        >
          <button
            type="button"
            className={`chip chip--small ${collected === "all" ? "chip--active" : ""}`}
            aria-pressed={collected === "all"}
            onClick={() => onCollectedChange("all")}
            data-testid="collected-all"
          >
            {t("filter.all")}
          </button>
          <button
            type="button"
            className={`chip chip--small ${collected === "collected" ? "chip--active" : ""}`}
            aria-pressed={collected === "collected"}
            onClick={() => onCollectedChange("collected")}
            title={isAuthed ? "" : t("filter.loginTitle")}
            data-testid="collected-collected"
          >
            {t("filter.collected")}
          </button>
          <button
            type="button"
            className={`chip chip--small ${collected === "not_collected" ? "chip--active" : ""}`}
            aria-pressed={collected === "not_collected"}
            onClick={() => onCollectedChange("not_collected")}
            title={isAuthed ? "" : t("filter.loginTitle")}
            data-testid="collected-not-collected"
          >
            {t("filter.notCollected")}
          </button>
        </div>

        <label className="filter-sheet__search">
          <Icon name="search" size={18} />
          <input
            className="input"
            type="search"
            placeholder={t("filter.searchPlaceholder")}
            aria-label={t("filter.searchPlaceholder")}
            value={search}
            onChange={(event) => onSearchChange(event.target.value)}
            data-testid="filter-search"
          />
        </label>

        <div className="filter-sheet__footer">
          <span className="filter-sheet__count" data-testid="filter-count">
            {visibleCount} / {total}
          </span>
          <button
            type="button"
            className="btn btn--ghost"
            onClick={() => {
              onCategoryChange(null);
              onCollectedChange("all");
              onSearchChange("");
            }}
          >
            {t("filter.clear")}
          </button>
          <button type="button" className="btn btn--primary" onClick={onClose}>
            {t("filter.done")}
          </button>
        </div>

        {!isAuthed && collected !== "all" && (
          <div className="filter-sheet__hint" data-testid="filter-login-hint">
            {t("filter.loginHint")}
          </div>
        )}
      </div>
    </Sheet>
  );
}
