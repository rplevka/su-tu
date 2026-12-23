import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { MapView } from "../components/MapView";
import { BottomSheet } from "../components/BottomSheet";
import { CandidateSheet } from "../components/CandidateSheet";
import { FilterSheet, type CollectedFilter } from "../components/FilterSheet";
import { SettingsSheet } from "../components/SettingsSheet";
import { ListPanel } from "../components/ListPanel";
import { FloatingControl } from "../components/FloatingControl";
import { closeMapSheets, onlyMapSheet, CLOSED_MAP_SHEETS, mapSheetsOpen } from "../components/sheetStack";
import { userMessage } from "../lib/errors";
import { useI18n } from "../i18n/LanguageContext";
import { usePois } from "../hooks/usePois";
import { useCategories } from "../hooks/useCategories";
import { useInvalidateVisits, useVisits } from "../hooks/useVisits";
import { useGeolocation } from "../hooks/useGeolocation";
import type { PoiFeature, StagingCandidatePoint, VisitSuccess } from "../lib/api";
import {
  fetchMe,
  fetchStagingCandidates,
  isAuthenticated,
  reviewStaging,
} from "../lib/api";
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
  const category = searchParams.get("category");
  const collectedParam = (searchParams.get("collected") as CollectedFilter | null) ?? "all";
  const search = searchParams.get("q") ?? searchParams.get("search") ?? "";
  const poiParam = searchParams.get("poi");

  const [bbox, setBbox] = useState<string | null>(null);
  const [zoom, setZoom] = useState<number>(7);
  const [selected, setSelected] = useState<PoiFeature | null>(null);
  const [selectedCandidate, setSelectedCandidate] = useState<StagingCandidatePoint | null>(null);
  const [candidateBusy, setCandidateBusy] = useState(false);
  const [candidateError, setCandidateError] = useState<string | null>(null);
  const [showCandidates, setShowCandidates] = useState(false);
  const [sheets, setSheets] = useState(CLOSED_MAP_SHEETS);
  const queryClient = useQueryClient();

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

  // Data-driven categories: chips, labels, and marker colors all come from
  // the API. An unknown slug still gets a chip and a generic marker fallback.
  const categoriesQuery = useCategories();
  const categories = useMemo(
    () =>
      (categoriesQuery.data ?? [])
        .filter((item) => item.is_enabled)
        .slice()
        .sort((a, b) => a.sort_order - b.sort_order),
    [categoriesQuery.data],
  );
  const categoryColors = useMemo(() => {
    const colors: Record<string, string> = {};
    for (const item of categories) {
      colors[item.slug] = item.color;
    }
    return colors;
  }, [categories]);

  const visitsQuery = useVisits();
  const invalidateVisits = useInvalidateVisits();
  const { position: userPos, error: geoError, loading: geoLoading, locate } = useGeolocation();
  const authed = isAuthenticated();
  const meQuery = useQuery({
    queryKey: ["me"],
    queryFn: fetchMe,
    enabled: authed,
    retry: false,
  });
  const isAdmin = meQuery.data?.role === "admin";
  const activeProvider = getActiveProvider();
  const candidatePointsQuery = useQuery({
    queryKey: ["admin", "staging", "candidates"],
    queryFn: fetchStagingCandidates,
    enabled: authed && isAdmin && showCandidates,
    staleTime: 30_000,
    retry: false,
  });
  const candidatePoints =
    isAdmin && showCandidates ? (candidatePointsQuery.data?.items ?? []) : [];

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

  const sortedPois = useMemo(() => {
    // List ordering: nearest-first when a position exists, by name otherwise.
    return sortPoisForList(filteredPois, userPos);
  }, [filteredPois, userPos]);

  const total = poisData?.total ?? allFeatures.length;
  const hasActiveFilter = Boolean(category || collected !== "all" || search.trim());

  // Handle poi param deep link: fetch and select if needed. The POI sheet is
  // never stacked on a filter, settings, or list sheet, so close that sheet
  // first and let the deep link win.
  useEffect(() => {
    if (!poiParam || allFeatures.length === 0) return;
    const id = Number(poiParam);
    if (Number.isNaN(id)) return;
    const found = allFeatures.find((f) => f.properties.id === id);
    if (!found) return;
    setSheets((current) => (mapSheetsOpen(current) ? closeMapSheets() : current));
    setSelectedCandidate(null);
    setCandidateError(null);
    setSelected(found);
  }, [poiParam, allFeatures]);

  const handleBoundsChange = useCallback(
    (newBbox: string, _center: [number, number], newZoom: number) => {
      setBbox(newBbox);
      if (Number.isFinite(newZoom)) setZoom(newZoom);
    },
    [],
  );

  const handleClose = useCallback(() => {
    setSelected(null);
    const next = new URLSearchParams(searchParams);
    next.delete("poi");
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  const closeCandidate = useCallback(() => {
    setSelectedCandidate(null);
    setCandidateError(null);
  }, []);

  const closeSheets = useCallback(() => {
    setSheets(closeMapSheets());
  }, []);

  const handleSelect = useCallback(
    (poi: PoiFeature) => {
      // Only one sheet may be open at a time.
      closeSheets();
      closeCandidate();
      setSelected(poi);
      const next = new URLSearchParams(searchParams);
      next.set("poi", String(poi.properties.id));
      setSearchParams(next, { replace: true });
    },
    [closeCandidate, closeSheets, searchParams, setSearchParams],
  );

  const handleSelectCandidate = useCallback(
    (candidate: StagingCandidatePoint) => {
      closeSheets();
      if (selected) handleClose();
      closeCandidate();
      setSelectedCandidate(candidate);
    },
    [closeCandidate, closeSheets, handleClose, selected],
  );

  const handleCandidateReview = useCallback(
    async (action: "approve" | "reject") => {
      if (!selectedCandidate) return;
      setCandidateError(null);
      setCandidateBusy(true);
      try {
        await reviewStaging(selectedCandidate.id, action);
        setSelectedCandidate(null);
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ["pois"] }),
          queryClient.invalidateQueries({ queryKey: ["admin", "staging", "candidates"] }),
        ]);
      } catch (e) {
        setCandidateError(userMessage(e, t));
      } finally {
        setCandidateBusy(false);
      }
    },
    [queryClient, selectedCandidate, t],
  );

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

  // Opening any sheet closes the POI sheet and the other sheets.
  const openFilters = useCallback(() => {
    if (selected) handleClose();
    closeCandidate();
    setSheets(onlyMapSheet("filters"));
  }, [selected, handleClose, closeCandidate]);

  const openSettings = useCallback(() => {
    if (selected) handleClose();
    closeCandidate();
    setSheets(onlyMapSheet("settings"));
  }, [selected, handleClose, closeCandidate]);

  const openList = useCallback(() => {
    if (selected) handleClose();
    closeCandidate();
    setSheets(onlyMapSheet("list"));
  }, [selected, handleClose, closeCandidate]);

  useEffect(() => {
    if (!showCandidates || !isAdmin) closeCandidate();
  }, [showCandidates, isAdmin, closeCandidate]);

  return (
    <div className="map-page map-shell" data-testid="map-page">
      <MapView
        pois={filteredPois}
        candidates={candidatePoints}
        selectedId={selected?.properties.id ?? null}
        onSelect={handleSelect}
        onSelectCandidate={handleSelectCandidate}
        userPosition={userPos}
        onBoundsChange={handleBoundsChange}
        visitedIds={visitedIds}
        categoryColors={categoryColors}
      />

      <div className="map-floating map-floating--top-left">
        <FloatingControl
          label={t("filter.title")}
          icon="funnel"
          onClick={openFilters}
          active={hasActiveFilter}
          testId="open-filters"
        />
      </div>

      <div className="map-floating map-floating--top-right">
        <FloatingControl
          label={t("settings.title")}
          icon="gear"
          onClick={openSettings}
          testId="open-settings"
        />
      </div>

      {!selected && (
        <div className="map-floating map-floating--bottom-right">
          <FloatingControl
            label={geoLoading ? t("map.locating") : t("map.locateMe")}
            icon="locate"
            onClick={locate}
            active={geoLoading}
            className={geoLoading ? "floating-control--busy" : undefined}
            testId="locate-btn"
          />
          <FloatingControl
            label={t("nav.list")}
            icon="list"
            onClick={openList}
            active={sheets.list}
            testId="open-list"
          />
        </div>
      )}

      {(isLoading ||
        error ||
        geoError ||
        userPos ||
        candidatePointsQuery.error ||
        (!isLoading && !error && zoom <= 8 && total > 0)) && (
        <div className="map-pills">
          {isLoading && (
            <div className="map-pill" data-testid="map-loading">
              {t("map.loadingPois")}
            </div>
          )}
          {error && (
            <div className="map-pill map-pill--error" data-testid="map-error">
              {userMessage(error, t, "map.loadFailed")}
            </div>
          )}
          {candidatePointsQuery.error && (
            <div className="map-pill map-pill--error" data-testid="candidates-error">
              {userMessage(candidatePointsQuery.error, t, "filter.candidatesFailed")}
            </div>
          )}
          {geoError && (
            <div className="map-pill map-pill--error" data-testid="geo-error">
              {geoError}
            </div>
          )}
          {userPos && (
            <div className="map-pill" data-testid="gps-accuracy">
              {t("map.gpsAccuracy", { count: userPos.accuracy.toFixed(0) })}
            </div>
          )}
          {!isLoading && !error && zoom <= 8 && total > 0 && (
            <div className="map-pill" data-testid="cluster-hint">
              {t("map.clusterHint", { count: total })}
            </div>
          )}
        </div>
      )}

      <div className="map-attribution" data-testid="tiles-attribution">
        {t("map.orbitAttribution", { provider: activeProvider.attribution })}
      </div>

      <FilterSheet
        open={sheets.filters}
        onClose={() => setSheets(closeMapSheets())}
        categories={categories}
        category={category}
        collected={collected}
        search={search}
        total={total}
        visibleCount={filteredPois.length}
        isAuthed={authed}
        isAdmin={isAdmin}
        showCandidates={showCandidates}
        onCategoryChange={handleCategoryChange}
        onCollectedChange={handleCollectedChange}
        onSearchChange={handleSearchChange}
        onShowCandidatesChange={setShowCandidates}
      />

      <SettingsSheet
        open={sheets.settings}
        onClose={() => setSheets(closeMapSheets())}
        authed={authed}
        isAdmin={isAdmin}
      />

      {sheets.list && (
        <ListPanel
          pois={sortedPois}
          visitedIds={visitedIds}
          userPos={userPos}
          categories={categories}
          search={search}
          category={category}
          collected={collected}
          isAuthed={authed}
          onSearchChange={handleSearchChange}
          onCategoryChange={handleCategoryChange}
          onCollectedChange={handleCollectedChange}
          onSelect={handleSelect}
          onClose={() => setSheets(closeMapSheets())}
        />
      )}

      <BottomSheet
        poi={selected}
        onClose={handleClose}
        userPosition={userPos}
        isCollected={selected ? visitedIds.has(selected.properties.id) : false}
        isAdmin={isAdmin}
        pointsValue={selected?.properties.points_value}
        onCollected={handleCollected}
      />

      <CandidateSheet
        candidate={selectedCandidate}
        onClose={closeCandidate}
        onApprove={() => void handleCandidateReview("approve")}
        onReject={() => void handleCandidateReview("reject")}
        busy={candidateBusy}
        error={candidateError}
      />
    </div>
  );
}
