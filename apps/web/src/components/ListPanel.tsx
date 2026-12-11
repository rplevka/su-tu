import type { PoiFeature } from "../lib/api";
import { haversineMeters } from "../lib/api";
import type { GeoPosition } from "../hooks/useGeolocation";
import { useI18n } from "../i18n/LanguageContext";
import { Sheet } from "./Sheet";

type ListPanelProps = {
  pois: PoiFeature[];
  visitedIds: Set<number>;
  userPos: GeoPosition | null;
  onSelect: (poi: PoiFeature) => void;
  onClose: () => void;
};

/**
 * List panel for the map route. Full-screen overlay on phone, left overlay
 * panel on tablet and desktop. Rows use the existing name, category,
 * distance and collected badge content.
 */
export function ListPanel({
  pois,
  visitedIds,
  userPos,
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
      className="list-sheet"
    >
      <div className="list-panel" data-testid="list-panel">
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
