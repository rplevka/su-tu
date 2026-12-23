import type { Category } from "../lib/api";
import { useI18n } from "../i18n/LanguageContext";
import { FilterControls, type CollectedFilter } from "./FilterControls";
import { Sheet } from "./Sheet";

export type { CollectedFilter };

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
  isAdmin?: boolean;
  showCandidates?: boolean;
  onCategoryChange: (category: string | null) => void;
  onCollectedChange: (collected: CollectedFilter) => void;
  onSearchChange: (search: string) => void;
  onShowCandidatesChange?: (show: boolean) => void;
};

/**
 * Data-driven filter sheet. The shared FilterControls component renders the
 * category chips, collected filter, search, and login hint. The sheet adds
 * the visible count and the Clear and Done actions.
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
  isAdmin = false,
  showCandidates = false,
  onCategoryChange,
  onCollectedChange,
  onSearchChange,
  onShowCandidatesChange,
}: FilterSheetProps) {
  const { t } = useI18n();

  return (
    <Sheet
      title={t("filter.title")}
      open={open}
      onClose={onClose}
      side="bottom"
      className="sheet--narrow"
    >
      <div className="filter-sheet" data-testid="filter-sheet">
        <FilterControls
          categories={categories}
          category={category}
          collected={collected}
          search={search}
          isAuthed={isAuthed}
          isAdmin={isAdmin}
          showCandidates={showCandidates}
          onCategoryChange={onCategoryChange}
          onCollectedChange={onCollectedChange}
          onSearchChange={onSearchChange}
          onShowCandidatesChange={onShowCandidatesChange}
        />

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
              onShowCandidatesChange?.(false);
            }}
          >
            {t("filter.clear")}
          </button>
          <button type="button" className="btn btn--primary" onClick={onClose}>
            {t("filter.done")}
          </button>
        </div>
      </div>
    </Sheet>
  );
}
