import type { Category, PoiFeature } from "../lib/api";
import { haversineMeters } from "../lib/api";
import type { GeoPosition } from "../hooks/useGeolocation";
import { useI18n } from "../i18n/LanguageContext";
import { Icon } from "./Icon";
import { FilterControls, type CollectedFilter } from "./FilterControls";
import { Sheet } from "./Sheet";

type ListPanelProps = {
  pois: PoiFeature[];
  visitedIds: Set<number>;
  userPos: GeoPosition | null;
  categories: Category[];
  search: string;
  category: string | null;
  collected: CollectedFilter;
  isAuthed: boolean;
  onSearchChange: (search: string) => void;
  onCategoryChange: (category: string | null) => void;
  onCollectedChange: (collected: CollectedFilter) => void;
  onSelect: (poi: PoiFeature) => void;
  onClose: () => void;
};

/**
 * List panel for the map route. Full-screen overlay on phone, left overlay
 * panel on tablet and desktop. The map stays visible and interactive behind
 * the panel. The top bar shares the filter and search controls with the
 * filter sheet, so the list can be narrowed without closing it.
 */
export function ListPanel({
  pois,
  visitedIds,
  userPos,
  categories,
  search,
  category,
  collected,
  isAuthed,
  onSearchChange,
  onCategoryChange,
  onCollectedChange,
  onSelect,
  onClose,
}: ListPanelProps) {
  const { t } = useI18n();

  return (
    <Sheet
      title={t("nav.list")}
      open
      onClose={onClose}
      side="left"
      backdrop={false}
      className="list-sheet"
    >
      <div className="list-panel" data-testid="list-panel">
        <div className="list-panel__topbar">
          <button
            type="button"
            className="icon-button list-panel__back"
            onClick={onClose}
            aria-label={t("nav.backToMap")}
            title={t("nav.backToMap")}
            data-testid="list-back"
          >
            <Icon name="arrow-left" size={20} />
          </button>
          <FilterControls
            categories={categories}
            category={category}
            collected={collected}
            search={search}
            isAuthed={isAuthed}
            onCategoryChange={onCategoryChange}
            onCollectedChange={onCollectedChange}
            onSearchChange={onSearchChange}
            compact
          />
        </div>

        <div className="poi-list__header" data-testid="list-count">
          {t("map.places", { count: pois.length })}
        </div>
        {pois.length === 0 ? (
          <div className="poi-list__empty" data-testid="list-empty">
            {t("map.listEmpty")}
          </div>
        ) : (
          <ul className="poi-list" data-testid="poi-list">
            {pois.map((poi) => {
              const [lon, lat] = poi.geometry.coordinates;
              const isCollected = visitedIds.has(poi.properties.id);
              const distance =
                userPos != null
                  ? haversineMeters(
                      { lat: userPos.lat, lon: userPos.lon },
                      { lat, lon },
                    )
                  : null;
              return (
                <li
                  key={poi.properties.id}
                  className={`poi-row${isCollected ? " poi-row--collected" : ""}`}
                  data-testid={`list-row-${poi.properties.id}`}
                  onClick={() => onSelect(poi)}
                >
                  <div className="poi-row__main">
                    <span className="poi-row__name">{poi.properties.name}</span>
                    <span className="poi-row__meta">
                      {poi.properties.category_slug === "soutok"
                        ? t("filter.soutok")
                        : poi.properties.category_slug === "pramen"
                          ? t("filter.pramen")
                          : poi.properties.category_slug}
                    </span>
                    <span className="poi-row__meta">
                      {lat.toFixed(5)}, {lon.toFixed(5)}
                      {distance != null
                        ? ` - ${t("map.mAway", { count: Math.round(distance) })}`
                        : ""}
                    </span>
                    {isCollected ? (
                      <span className="poi-row__badge">{t("filter.collected")}</span>
                    ) : (
                      <span className="poi-row__badge poi-row__badge--muted">
                        {t("filter.notCollected")}
                      </span>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Sheet>
  );
}
