import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { MapView } from "../components/MapView";
import { BottomSheet } from "../components/BottomSheet";
import { FilterBar, type CollectedFilter } from "../components/FilterBar";
import { LanguageToggle, useI18n } from "../i18n/LanguageContext";
import { usePois } from "../hooks/usePois";
import { useInvalidateVisits, useVisits } from "../hooks/useVisits";
import { useGeolocation } from "../hooks/useGeolocation";
import type { PoiFeature, VisitSuccess } from "../lib/api";
import { haversineMeters, isAuthenticated } from "../lib/api";
import {
  filterPoisByCategory,
  filterPoisByCollected,
  filterPoisBySearch,
  sortPoisForList,
} from "../lib/clustering";
import { getActiveProvider } from "../lib/mapProviders";

export function MapPage() {
  const { t } = useI18n();
  const [searchParams, setSearchParams] = useSearchParams();
  const category = searchParams.get("category"); // soutok | pramen | null
  const collectedParam = (searchParams.get("collected") as CollectedFilter | null) ?? "all";
  const search = searchParams.get("q") ?? searchParams.get("search") ?? "";
  const poiParam = searchParams.get("poi");

  const [bbox, setBbox] = useState<string | null>(null);
  const [zoom, setZoom] = useState<number>(7);
  const [selected, setSelected] = useState<PoiFeature | null>(null);
  const [view, setView] = useState<"map" | "list">("map");

  const collected: CollectedFilter = ["all", "collected", "not_collected"].includes(collectedParam)
    ? collectedParam
    : "all";

  // In-memory only: search keystrokes never trigger a network load.
  // The loader depends only on bbox plus category, so typing stays
  // network-free with no extra network request per keystroke.
  const { data: poisData, isLoading, error } = usePois({
    bbox,
    category: category ?? undefined,
    limit: 100,
    status: "published",
  });

  const visitsQuery = useVisits();
  const invalidateVisits = useInvalidateVisits();
  const { position: userPos, error: geoError, loading: geoLoading, locate } = useGeolocation();
  const authed = isAuthenticated();
  const activeProvider = getActiveProvider();

  const handleCollected = useCallback(
    (_visit: VisitSuccess) => {
      void invalidateVisits();
    },
    [invalidateVisits],
  );

  const visitedIds = useMemo(() => {
    if (!visitsQuery.data) return new Set<number>();
    return new Set(visitsQuery.data.map((v) => v.poi_id));
  }, [visitsQuery.data]);

  // Filter client-side for category plus collected plus search via shared
  // clustering helpers so launch-volume behavior is covered without network
  // calls. Server already filters by category, client re-applies for safety.
  // One shared filtered set for both map and list: category, then
  // collected-state, then name search in that order. Pure and network-free
  // so typing never triggers a request.
  const allFeatures = poisData?.features ?? [];
  const filteredPois = useMemo(() => {
    const byCategory = filterPoisByCategory(allFeatures, category);
    const byCollected = filterPoisByCollected(byCategory, collected, authed ? visitedIds : null);
    return filterPoisBySearch(byCollected, search);
  }, [allFeatures, category, collected, authed, visitedIds, search]);
  // Keep legacy name for shared filtered state.
  const filteredFeatures = filteredPois;

  const sortedPois = useMemo(() => {
    // List ordering: nearest-first when a position exists, by name otherwise.
    // Map clustering uses filteredPois directly - same filtered set, order
    // only matters for the list.
    return sortPoisForList(filteredPois, userPos);
  }, [filteredPois, userPos]);

  const total = poisData?.total ?? allFeatures.length;

  // Handle poi param deep link: fetch and select if needed
  useEffect(() => {
    if (poiParam && allFeatures.length > 0) {
      const id = Number(poiParam);
      if (!Number.isNaN(id)) {
        const found = allFeatures.find((f) => f.properties.id === id);
        if (found) setSelected(found);
      }
    }
  }, [poiParam, allFeatures]);

  const handleBoundsChange = useCallback(
    (newBbox: string, _center: [number, number], newZoom: number) => {
      setBbox(newBbox);
      if (Number.isFinite(newZoom)) setZoom(newZoom);
    },
    [],
  );

  const handleSelect = useCallback(
    (poi: PoiFeature) => {
      setSelected(poi);
      const next = new URLSearchParams(searchParams);
      next.set("poi", String(poi.properties.id));
      setSearchParams(next, { replace: true });
    },
    [searchParams, setSearchParams],
  );

  const handleClose = useCallback(() => {
    setSelected(null);
    const next = new URLSearchParams(searchParams);
    next.delete("poi");
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  const handleCategoryChange = useCallback(
    (c: string | null) => {
      const next = new URLSearchParams(searchParams);
      if (c) next.set("category", c);
      else next.delete("category");
      setSearchParams(next);
    },
    [searchParams, setSearchParams],
  );

  const handleCollectedChange = useCallback(
    (v: CollectedFilter) => {
      // In-memory only - no extra network request on selector change.
      const next = new URLSearchParams(searchParams);
      if (v === "all") next.delete("collected");
      else next.set("collected", v);
      setSearchParams(next);
    },
    [searchParams, setSearchParams],
  );

  const handleSearchChange = useCallback(
    (s: string) => {
      // In-memory only - no extra network request per keystroke.
      const next = new URLSearchParams(searchParams);
      if (s) next.set("q", s);
      else {
        next.delete("q");
        next.delete("search");
      }
      setSearchParams(next);
    },
    [searchParams, setSearchParams],
  );

  return (
    <div className="map-page" data-testid="map-page">
      <header className="map-header">
        <h1 className="map-header__title">su-tu</h1>
        <span className="map-header__subtitle">{t("app.tagline")}</span>
        <nav className="map-header__nav">
          <Link to="/leaderboard" className="map-header__link" data-testid="nav-leaderboard">
            {t("nav.leaderboard")}
          </Link>
          <Link to="/rules" className="map-header__link" data-testid="nav-rules">
            {t("nav.rules")}
          </Link>
          <Link to="/profile" className="map-header__link" data-testid="nav-profile">
            {t("nav.profile")}
          </Link>
          <Link to="/about" className="map-header__link">
            {t("nav.about")}
          </Link>
          <LanguageToggle />
        </nav>
      </header>

      <FilterBar
        category={category}
        collected={collected}
        search={search}
        onCategoryChange={handleCategoryChange}
        onCollectedChange={handleCollectedChange}
        onSearchChange={handleSearchChange}
        total={total}
        visibleCount={filteredFeatures.length}
        isAuthed={authed}
      />

      <div className="view-toggle" data-testid="view-toggle" role="tablist" aria-label="Map or list">
        <button
          className={`view-toggle__btn ${view === "map" ? "view-toggle__btn--active" : ""}`}
          onClick={() => setView("map")}
          data-testid="tab-map"
          role="tab"
          aria-selected={view === "map"}
        >
          {t("nav.map")}
        </button>
        <button
          className={`view-toggle__btn ${view === "list" ? "view-toggle__btn--active" : ""}`}
          onClick={() => setView("list")}
          data-testid="tab-list"
          role="tab"
          aria-selected={view === "list"}
        >
          {t("nav.list")}
        </button>
      </div>

      {view === "map" && (
        <div className="map-wrapper">
          <MapView
            items={filteredPois.map((feature) => ({ kind: "poi" as const, feature }))}
            selectedPoi={selected}
            onSelect={handleSelect}
            userPosition={userPos}
            onBoundsChange={handleBoundsChange}
            visitedIds={visitedIds}
          />

          <div className="map-controls">
            <button
              className="locate-btn"
              onClick={locate}
              disabled={geoLoading}
              title={geoError ?? t("map.locateMe")}
              data-testid="locate-btn"
            >
              {geoLoading ? t("map.locating") : `◎ ${t("map.locate")}`}
            </button>
            {geoError && <span className="locate-error">{geoError}</span>}
            {userPos && (
              <span className="locate-accuracy">
                ±{userPos.accuracy.toFixed(0)} m
              </span>
            )}
          </div>

          {isLoading && <div className="map-loading">{t("map.loadingPois")}</div>}
          {error && (
            <div className="map-error">
              {t("map.loadFailed", { message: (error as Error).message })}
            </div>
          )}
          {!isLoading && !error && zoom <= 8 && total > 0 && (
            <div className="map-cluster-hint" data-testid="cluster-hint">
              {t("map.clusterHint", { count: total })}
            </div>
          )}

          <BottomSheet
            poi={selected}
            onClose={handleClose}
            userPosition={userPos}
            isCollected={selected ? visitedIds.has(selected.properties.id) : false}
            onCollected={handleCollected}
          />
        </div>
      )}

      {view === "list" && (
        <div className="poi-list-wrap">
          <div className="map-controls">
            <button
              className="locate-btn"
              onClick={locate}
              disabled={geoLoading}
              title={geoError ?? t("map.locateMe")}
              data-testid="locate-btn"
            >
              {geoLoading ? t("map.locating") : `◎ ${t("map.locate")}`}
            </button>
            {geoError && <span className="locate-error">{geoError}</span>}
            {userPos && (
              <span className="locate-accuracy">
                ±{userPos.accuracy.toFixed(0)} m
              </span>
            )}
          </div>
          <div className="poi-list__header" data-testid="list-count">
            {isLoading
              ? t("map.loading")
              : `${t("map.places", { count: sortedPois.length })} ${t("map.visibleSuffix", { count: filteredPois.length })}`}
          </div>
          {sortedPois.length === 0 && !isLoading ? (
            <div className="poi-list__empty" data-testid="list-empty">
              {t("map.listEmpty")}
            </div>
          ) : (
            <ul className="poi-list" data-testid="poi-list">
              {sortedPois.map((poi) => {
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
                    onClick={() => handleSelect(poi)}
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
          <BottomSheet
            poi={selected}
            onClose={handleClose}
            userPosition={userPos}
            isCollected={selected ? visitedIds.has(selected.properties.id) : false}
            onCollected={handleCollected}
          />
        </div>
      )}

      <footer className="map-footer">
        <span data-testid="tiles-attribution">
          {t("map.orbitAttribution", { provider: activeProvider.attribution })}
        </span>
        <span>
          {t("map.footerNote").split("GET /pois?bbox=")[0]}
          <code>GET /pois?bbox=</code>
          {t("map.footerNote").split("GET /pois?bbox=")[1] ?? ""}
        </span>
      </footer>
    </div>
  );
}
