export type CollectedFilter = "all" | "collected" | "not_collected";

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
  // share map state — URL sync handled by parent via callbacks
  const handleShare = async () => {
    const url = window.location.href;
    try {
      if (navigator.share) {
        await navigator.share({ title: "su-tu map", url });
      } else if (navigator.clipboard) {
        await navigator.clipboard.writeText(url);
        alert("Link copied");
      } else {
        window.prompt("Copy link:", url);
      }
    } catch {
      // ignore
    }
  };

  return (
    <div className="filter-bar" data-testid="filter-bar">
      <div className="filter-bar__row">
        <div className="filter-chips" role="group" aria-label="Category">
          <button
            className={`chip ${!category ? "chip--active" : ""}`}
            onClick={() => onCategoryChange(null)}
            data-testid="chip-all"
          >
            All
          </button>
          <button
            className={`chip ${category === "soutok" ? "chip--active" : ""}`}
            onClick={() => onCategoryChange(category === "soutok" ? null : "soutok")}
            data-testid="chip-soutok"
          >
            Soutok
          </button>
          <button
            className={`chip ${category === "pramen" ? "chip--active" : ""}`}
            onClick={() => onCategoryChange(category === "pramen" ? null : "pramen")}
            data-testid="chip-pramen"
          >
            Pramen
          </button>
        </div>

        <div className="filter-chips" role="group" aria-label="Collected">
          <button
            className={`chip chip--small ${collected === "all" ? "chip--active" : ""}`}
            onClick={() => onCollectedChange("all")}
          >
            All
          </button>
          <button
            className={`chip chip--small ${collected === "collected" ? "chip--active" : ""}`}
            onClick={() => onCollectedChange("collected")}
            title={isAuthed ? "" : "Login to use collected filter"}
          >
            Collected
          </button>
          <button
            className={`chip chip--small ${collected === "not_collected" ? "chip--active" : ""}`}
            onClick={() => onCollectedChange("not_collected")}
            title={isAuthed ? "" : "Login to use collected filter"}
          >
            Not collected
          </button>
        </div>
      </div>

      <div className="filter-bar__row">
        <input
          className="filter-search"
          type="search"
          placeholder="Search name…"
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
          data-testid="filter-search"
        />
        <button className="btn btn--ghost btn--small" onClick={handleShare}>
          Share map
        </button>
        <span className="filter-count" data-testid="filter-count">
          {visibleCount} / {total}
        </span>
      </div>

      {!isAuthed && collected !== "all" && (
        <div className="filter-hint">Login to filter by collected state — currently showing all.</div>
      )}
    </div>
  );
}
