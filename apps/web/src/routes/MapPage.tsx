import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { MapView } from "../components/MapView";
import { BottomSheet } from "../components/BottomSheet";
import { FilterBar } from "../components/FilterBar";
import { LanguageToggle, useI18n } from "../i18n/LanguageContext";
import { useMapPois } from "../hooks/useMapPois";
import { usePoiSearch } from "../hooks/usePoiSearch";
import { usePoiList } from "../hooks/usePoiList";
import { usePoiById } from "../hooks/usePoiById";
import { useInvalidateVisits, useVisits } from "../hooks/useVisits";
import { useGeolocation } from "../hooks/useGeolocation";
import type { CollectedFilter, PoiFeature, VisitSuccess } from "../lib/api";
import { haversineMeters, isAuthenticated } from "../lib/api";
import { sortPoisForList } from "../lib/clustering";
import { CZ_CENTER } from "../lib/map";
import { mapResponseToItems, resolveSelectedPoi, type MapItem } from "../lib/mapItems";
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
  const [mapCenter, setMapCenter] = useState<[number, number]>(CZ_CENTER);
  const [selected, setSelected] = useState<PoiFeature | null>(null);
  const [flyToPoi, setFlyToPoi] = useState<PoiFeature | null>(null);
  const [view, setView] = useState<"map" | "list">("map");

  const collected: CollectedFilter = ["all", "collected", "not_collected"].includes(collectedParam)
    ? collectedParam
    : "all";
  const authed = isAuthenticated();
  // Anonymous users have no collected set, so "not collected" means "all".
  // "collected" stays as-is: the server answers an empty page for them.
  const effectiveCollected: CollectedFilter =
    !authed && collected === "not_collected" ? "all" : collected;

  const visitsQuery = useVisits();
  const invalidateVisits = useInvalidateVisits();
  const queryClient = useQueryClient();
  const { position: userPos, error: geoError, loading: geoLoading, locate } = useGeolocation();
  const activeProvider = getActiveProvider();

  const mapQ = useMapPois({
    bbox,
    zoom,
    category,
    collected: effectiveCollected,
    enabled: view === "map" && search.trim() === "",
  });
  const searchQ = usePoiSearch({
    search,
    category,
    collected: effectiveCollected,
    enabled: search.trim().length > 0,
  });
  const listQ = usePoiList({
    lat: userPos?.lat ?? mapCenter[1],
    lon: userPos?.lon ?? mapCenter[0],
    category,
    collected: effectiveCollected,
    enabled: view === "list" && search.trim() === "",
  });

  const handleCollected = useCallback(
    (_visit: VisitSuccess) => {
      void invalidateVisits();
      void queryClient.invalidateQueries({ queryKey: ["pois"] });
    },
    [invalidateVisits, queryClient],
  );

  const visitedIds = useMemo(() => {
    if (!visitsQuery.data) return new Set<number>();
    return new Set(visitsQuery.data.map((v) => v.poi_id));
  }, [visitsQuery.data]);

  // Server views: map bbox plus zoom, list by distance, search by name.
  // Search replaces the viewport data on both map and list so results are
  // individual points regardless of the current zoom.
  const searchActive = search.trim().length > 0;
  const mapItems: MapItem[] = useMemo(
    () =>
      searchActive
        ? (searchQ.data?.features ?? []).map((feature) => ({
            kind: "poi" as const,
            feature,
          }))
        : mapQ.data
          ? mapResponseToItems(mapQ.data)
          : [],
    [searchActive, searchQ.data, mapQ.data],
  );
  const listPois = searchActive ? (searchQ.data?.features ?? []) : (listQ.data?.features ?? []);
  const allItems = useMemo(
    () => [...mapItems, ...listPois.map((feature) => ({ kind: "poi" as const, feature }))],
    [mapItems, listPois],
  );
  const sortedPois = useMemo(() => sortPoisForList(listPois, userPos), [listPois, userPos]);
  const mapMode = searchActive ? "points" : (mapQ.data?.mode ?? "clusters");
  const total = searchActive
    ? (searchQ.data?.total ?? 0)
    : view === "map"
      ? (mapQ.data?.total ?? 0)
      : (listQ.data?.total ?? 0);
  const visibleCount = searchActive
    ? listPois.length
    : view === "map"
      ? mapMode === "clusters"
        ? total
        : mapItems.length
      : sortedPois.length;
  const isLoading = searchActive
    ? searchQ.isLoading
    : view === "map"
      ? mapQ.isLoading
      : listQ.isLoading;
  const error = searchActive ? searchQ.error : view === "map" ? mapQ.error : listQ.error;

  // Deep link: only the ?poi= value captured at mount flies the map. Later
  // marker or list clicks set the same param but must not move the viewport.
  const initialPoiParamRef = useRef(poiParam);
  const poiParamId = poiParam && !Number.isNaN(Number(poiParam)) ? Number(poiParam) : null;
  const poiInCurrentData = allItems.some(
    (item) => item.kind === "poi" && item.feature.properties.id === poiParamId,
  );
  const deepLinkQ = usePoiById(poiParamId, !poiInCurrentData);
  const didInitialDeepLinkRef = useRef(false);
  const selectedFromDeepLink = resolveSelectedPoi(poiParamId, allItems, deepLinkQ.data);

  useEffect(() => {
    const initialAttempt = !didInitialDeepLinkRef.current;
    const initialDataSettled = poiInCurrentData || deepLinkQ.isFetched;
    if (initialAttempt && initialDataSettled) {
      didInitialDeepLinkRef.current = true;
    }
    if (!selectedFromDeepLink) return;
    setSelected(selectedFromDeepLink);
    if (
      initialAttempt &&
      initialDataSettled &&
      initialPoiParamRef.current != null &&
      String(selectedFromDeepLink.properties.id) === initialPoiParamRef.current
    ) {
      setFlyToPoi(selectedFromDeepLink);
    }
  }, [selectedFromDeepLink, poiInCurrentData, deepLinkQ.isFetched]);

  const handleBoundsChange = useCallback(
    (newBbox: string, center: [number, number], newZoom: number) => {
      setBbox(newBbox);
      setMapCenter(center);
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

  const handleFlyComplete = useCallback(() => setFlyToPoi(null), []);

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
      const next = new URLSearchParams(searchParams);
      if (v === "all") next.delete("collected");
      else next.set("collected", v);
      setSearchParams(next);
    },
    [searchParams, setSearchParams],
  );

  const handleSearchChange = useCallback(
    (s: string) => {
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
        visibleCount={visibleCount}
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
            items={mapItems}
            selectedPoi={selected}
            flyToPoi={flyToPoi}
            onFlyComplete={handleFlyComplete}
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
          {!isLoading && !error && mapMode === "clusters" && total > 0 && (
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
              : `${t("map.places", { count: sortedPois.length })} ${t("map.visibleSuffix", { count: visibleCount })}`}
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
          {t("map.footerNote").split("GET /pois/map?bbox=")[0]}
          <code>GET /pois/map?bbox=</code>
          {t("map.footerNote").split("GET /pois/map?bbox=")[1] ?? ""}
        </span>
      </footer>
    </div>
  );
}
