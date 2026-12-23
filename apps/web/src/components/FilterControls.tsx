import type { Category } from "../lib/api";
import { useI18n } from "../i18n/LanguageContext";
import { Icon } from "./Icon";

export type CollectedFilter = "all" | "collected" | "not_collected";

type FilterControlsProps = {
  categories: Category[];
  category: string | null;
  collected: CollectedFilter;
  search: string;
  isAuthed: boolean;
  isAdmin?: boolean;
  showCandidates?: boolean;
  onCategoryChange: (category: string | null) => void;
  onCollectedChange: (collected: CollectedFilter) => void;
  onSearchChange: (search: string) => void;
  onShowCandidatesChange?: (show: boolean) => void;
  compact?: boolean;
};

/**
 * Shared filter and search controls used by the filter sheet and the list
 * panel top bar. Data-driven category chips follow enabled categories, with
 * an "all" chip first. Existing test ids stay stable.
 */
export function FilterControls({
  categories,
  category,
  collected,
  search,
  isAuthed,
  isAdmin = false,
  showCandidates = false,
  onCategoryChange,
  onCollectedChange,
  onSearchChange,
  onShowCandidatesChange,
  compact = false,
}: FilterControlsProps) {
  const { t, locale } = useI18n();
  const enabled = categories.filter((item) => item.is_enabled);
  const labelFor = (item: Category) =>
    locale === "en" && item.name_en ? item.name_en : item.name;

  const collectedOptions: Array<{ value: CollectedFilter; label: string }> = [
    { value: "all", label: t("filter.all") },
    { value: "collected", label: t("filter.collected") },
    { value: "not_collected", label: t("filter.notCollected") },
  ];

  return (
    <div
      className={`filter-controls${compact ? " filter-controls--compact" : ""}`}
      data-testid="filter-controls"
    >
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
        {collectedOptions.map(({ value, label }) => (
          <button
            key={value}
            type="button"
            className={`chip chip--small ${collected === value ? "chip--active" : ""}`}
            aria-pressed={collected === value}
            onClick={() => onCollectedChange(value)}
            title={isAuthed ? "" : t("filter.loginTitle")}
            data-testid={`collected-${value.replace(/_/g, "-")}`}
          >
            {label}
          </button>
        ))}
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

      {isAdmin && onShowCandidatesChange && (
        <div className="filter-sheet__candidates" data-testid="filter-candidates">
          <div
            className="filter-sheet__chips"
            role="group"
            aria-label={t("filter.candidatesGroup")}
          >
            <button
              type="button"
              className={`chip chip--small ${showCandidates ? "chip--active" : ""}`}
              aria-pressed={showCandidates}
              onClick={() => onShowCandidatesChange(!showCandidates)}
              data-testid="filter-show-candidates"
            >
              {t("filter.showCandidates")}
            </button>
          </div>
          {showCandidates && (
            <div className="filter-sheet__hint" data-testid="filter-candidates-hint">
              {t("filter.candidatesHint")}
            </div>
          )}
        </div>
      )}

      {!isAuthed && collected !== "all" && (
        <div className="filter-sheet__hint" data-testid="filter-login-hint">
          {t("filter.loginHint")}
        </div>
      )}
    </div>
  );
}
