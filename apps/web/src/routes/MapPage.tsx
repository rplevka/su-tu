import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  INITIAL_ROTATION_STATE,
  needsHeadingPermission,
  toggleHeadingUp,
  toggleRotationLock,
  type RotationLockState,
} from "@su-tu/shared";
import { MapView } from "../components/MapView";
import { BottomSheet } from "../components/BottomSheet";
import { CandidateSheet } from "../components/CandidateSheet";
import { FilterSheet, type CollectedFilter } from "../components/FilterSheet";
import { SettingsSheet } from "../components/SettingsSheet";
import { ListPanel } from "../components/ListPanel";
import { FloatingControl } from "../components/FloatingControl";
import { StartupTipsDialog } from "../components/StartupTipsDialog";
import { GeoPermissionDialog } from "../components/GeoPermissionDialog";
import { useTipsPreference } from "../hooks/useTipsPreference";
import {
  loadPermissionsOnboardingSeen,
  persistPermissionsOnboardingSeen,
  shouldOpenStartupTips,
} from "../lib/permissions";
import { closeMapSheets, onlyMapSheet, CLOSED_MAP_SHEETS, mapSheetsOpen } from "../components/sheetStack";
import { userMessage } from "../lib/errors";
import { useI18n } from "../i18n/LanguageContext";
import { usePois } from "../hooks/usePois";
import { useCategories } from "../hooks/useCategories";
import { useInvalidateVisits, useVisits } from "../hooks/useVisits";
import { useGeolocation } from "../hooks/useGeolocation";
import { useDeviceHeading } from "../hooks/useDeviceHeading";
import type { PoiFeature, StagingCandidatePoint, VisitSuccess } from "../lib/api";
import {
  fetchMe,
  fetchPoiById,
  fetchStagingCandidates,
  isAuthenticated,
  patchPoi,
  reviewStaging,
} from "../lib/api";
import {
  filterPoisByCategory,
  filterPoisByCollected,
  filterPoisBySearch,
  sortPoisForList,
} from "../lib/clustering";
import { getActiveProvider } from "../lib/mapProviders";

let startupTipsHandled = false;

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
  const [focusPoi, setFocusPoi] = useState<{
    id: number;
    lon: number;
    lat: number;
    nonce: number;
  } | null>(null);
  const [selectedCandidate, setSelectedCandidate] = useState<StagingCandidatePoint | null>(null);
  const [candidateBusy, setCandidateBusy] = useState(false);
  const [candidateError, setCandidateError] = useState<string | null>(null);
  const [showCandidates, setShowCandidates] = useState(false);
  const [sheets, setSheets] = useState(CLOSED_MAP_SHEETS);
  const [fixTarget, setFixTarget] = useState<{ poi: PoiFeature; lat: number; lon: number } | null>(null);
  const [fixSaving, setFixSaving] = useState(false);
  const [fixError, setFixError] = useState<string | null>(null);
  const [fixSuccess, setFixSuccess] = useState<string | null>(null);
  const [stickyPoiError, setStickyPoiError] = useState<Error | null>(null);
  const [geoPermissionOpen, setGeoPermissionOpen] = useState(
    () => !loadPermissionsOnboardingSeen(),
  );
  const [geoStartupSettled, setGeoStartupSettled] = useState(false);
  const [following, setFollowing] = useState(false);
  const [rotation, setRotation] = useState<RotationLockState>(INITIAL_ROTATION_STATE);
  const { rotationLocked, rotateMap } = rotation;
  const queryClient = useQueryClient();

  const collected: CollectedFilter = ["all", "collected", "not_collected"].includes(collectedParam)
    ? collectedParam
    : "all";

  // In-memory only: search keystrokes never trigger a network load.
  // The loader depends only on bbox plus category, so typing stays
  // network-free with no extra network request per keystroke.
  const { data: poisData, isLoading, isFetching, error } = usePois({
    bbox,
    category: category ?? undefined,
    limit: 100,
    status: "published",
  });

  // Keep the last POI load error visible while the next viewport request is
  // pending and clear it only after a settled successful response. This
  // prevents the error pill from flashing on every pan or filter change.
  useEffect(() => {
    if (error) {
      setStickyPoiError(error);
    } else if (!isFetching && poisData) {
      setStickyPoiError(null);
    }
  }, [error, isFetching, poisData]);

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
  const {
    position: userPos,
    error: geoError,
    errorCode: geoErrorCode,
    loading: geoLoading,
    locate,
  } = useGeolocation();
  const { heading, requestPermission } = useDeviceHeading();
  const azimuth =
    heading == null ? null : ((Math.round(heading) % 360) + 360) % 360;
  const authed = isAuthenticated();
  const meQuery = useQuery({
    queryKey: ["me"],
    queryFn: fetchMe,
    enabled: authed,
    retry: false,
  });
  const isAdmin = meQuery.data?.role === "admin";
  const tipsPref = useTipsPreference({ authed, me: meQuery.data, meLoading: meQuery.isLoading });
  const [tipsOpen, setTipsOpen] = useState(false);
  const startupTipsGate = shouldOpenStartupTips({
    tipsReady: tipsPref.ready,
    handled: startupTipsHandled,
    geoPermissionOpen,
    geoLoading,
    geoStartupSettled,
  });
  useEffect(() => {
    if (!tipsPref.ready || startupTipsHandled) return;
    if (!startupTipsGate) return;
    if (poiParam || selected || selectedCandidate || mapSheetsOpen(sheets)) return;
    startupTipsHandled = true;
    if (tipsPref.showTips) setTipsOpen(true);
  }, [
    tipsPref.ready,
    tipsPref.showTips,
    startupTipsGate,
    poiParam,
    selected,
    selectedCandidate,
    sheets,
  ]);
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

  const mapPois = useMemo(() => {
    if (!selected) return filteredPois;
    if (filteredPois.some((poi) => poi.properties.id === selected.properties.id)) {
      return filteredPois;
    }
    return [...filteredPois, selected];
  }, [filteredPois, selected]);

  const total = poisData?.total ?? allFeatures.length;
  const hasActiveFilter = Boolean(category || collected !== "all" || search.trim());
  const fixMoved =
    fixTarget != null &&
    (Math.abs(fixTarget.lat - fixTarget.poi.geometry.coordinates[1]) > 1e-9 ||
      Math.abs(fixTarget.lon - fixTarget.poi.geometry.coordinates[0]) > 1e-9);

  const stopFollowing = useCallback(() => {
    setFollowing(false);
  }, []);

  useEffect(() => {
    if (geoError) setFollowing(false);
  }, [geoError]);

  useEffect(() => {
    if (geoErrorCode === 1 || geoErrorCode === 2) {
      setGeoPermissionOpen(true);
    } else if (geoErrorCode === null && userPos) {
      setGeoPermissionOpen(false);
    }
  }, [geoErrorCode, userPos]);

  useEffect(() => {
    if (geoError || geoErrorCode !== null || userPos) setGeoStartupSettled(true);
  }, [geoError, geoErrorCode, userPos]);

  const handleGeoPermissionRetry = useCallback(() => {
    persistPermissionsOnboardingSeen();
    setGeoPermissionOpen(false);
    locate();
  }, [locate]);

  const handleGeoPermissionClose = useCallback(() => {
    persistPermissionsOnboardingSeen();
    setGeoPermissionOpen(false);
    setGeoStartupSettled(true);
  }, []);

  const handleLocatePress = useCallback(() => {
    if (following) {
      setFollowing(false);
      return;
    }
    setFollowing(true);
    locate();
  }, [following, locate]);

  const autoLocateRanRef = useRef(false);
  useEffect(() => {
    if (autoLocateRanRef.current) return;
    autoLocateRanRef.current = true;
    if (!loadPermissionsOnboardingSeen()) {
      setGeoPermissionOpen(true);
      return;
    }
    locate();
  }, [locate]);

  const handleRotatePress = useCallback(() => {
    const next = toggleHeadingUp(rotation);
    if (needsHeadingPermission(rotation, next)) void requestPermission();
    setRotation(next);
  }, [requestPermission, rotation]);

  const handleRotationLockToggle = useCallback(() => {
    const next = toggleRotationLock(rotation);
    if (needsHeadingPermission(rotation, next)) void requestPermission();
    setRotation(next);
  }, [requestPermission, rotation]);

  const focusOnPoi = useCallback((poi: PoiFeature) => {
    setFollowing(false);
    const [lon, lat] = poi.geometry.coordinates;
    setFocusPoi((current) => ({
      id: poi.properties.id,
      lon,
      lat,
      nonce: (current?.nonce ?? 0) + 1,
    }));
  }, []);

  // Handle poi param deep link: fetch and select if needed. The POI sheet is
  // never stacked on a filter, settings, or list sheet, so close that sheet
  // first and let the deep link win.
  useEffect(() => {
    if (!poiParam) return;
    const id = Number(poiParam);
    if (Number.isNaN(id)) return;
    const found = allFeatures.find((f) => f.properties.id === id);
    if (found) {
      if (selected?.properties.id !== id) {
        setSheets((current) => (mapSheetsOpen(current) ? closeMapSheets() : current));
        setSelectedCandidate(null);
        setCandidateError(null);
        setSelected(found);
        focusOnPoi(found);
      }
      return;
    }
    if (selected?.properties.id === id) return;
    let cancelled = false;
    fetchPoiById(id)
      .then((poi) => {
        if (cancelled) return;
        setSheets((current) => (mapSheetsOpen(current) ? closeMapSheets() : current));
        setSelectedCandidate(null);
        setCandidateError(null);
        setSelected(poi);
        focusOnPoi(poi);
      })
      .catch(() => {
        // Leave current selection unchanged when deep link cannot be resolved.
      });
    return () => {
      cancelled = true;
    };
  }, [poiParam, allFeatures, selected?.properties.id, focusOnPoi]);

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

  const handleStartFixPosition = useCallback(
    (poi: PoiFeature) => {
      const [lon, lat] = poi.geometry.coordinates;
      closeSheets();
      closeCandidate();
      setFixError(null);
      setFixSuccess(null);
      setFixSaving(false);
      setFixTarget({ poi, lat, lon });
    },
    [closeCandidate, closeSheets],
  );

  const handleCancelFixPosition = useCallback(() => {
    setFixTarget(null);
    setFixError(null);
  }, []);

  const handleFixPick = useCallback((lat: number, lon: number) => {
    setFixTarget((current) => (current ? { ...current, lat, lon } : current));
  }, []);

  const handleSaveFixPosition = useCallback(async () => {
    if (!fixTarget || !fixMoved) return;
    setFixError(null);
    setFixSuccess(null);
    setFixSaving(true);
    try {
      const id = fixTarget.poi.properties.id;
      const { lat, lon } = fixTarget;
      await patchPoi(id, { lat, lon });
      setSelected((current) =>
        current && current.properties.id === id
          ? {
              ...current,
              geometry: { ...current.geometry, coordinates: [lon, lat] },
            }
          : current,
      );
      setFixSuccess(t("detail.movedTo", { id, lat, lon }));
      setFixTarget(null);
      await queryClient.invalidateQueries({ queryKey: ["pois"] });
    } catch (e) {
      setFixError(userMessage(e, t));
    } finally {
      setFixSaving(false);
    }
  }, [fixMoved, fixTarget, queryClient, t]);

  const handleSelect = useCallback(
    (poi: PoiFeature) => {
      // Only one sheet may be open at a time.
      setFollowing(false);
      closeSheets();
      closeCandidate();
      setSelected(poi);
      const next = new URLSearchParams(searchParams);
      next.set("poi", String(poi.properties.id));
      setSearchParams(next, { replace: true });
    },
    [closeCandidate, closeSheets, searchParams, setSearchParams],
  );

  const handleOpenSpring = useCallback(
    (spring: PoiFeature) => {
      closeSheets();
      closeCandidate();
      setSelected(spring);
      focusOnPoi(spring);
      const next = new URLSearchParams(searchParams);
      next.set("poi", String(spring.properties.id));
      setSearchParams(next, { replace: true });
    },
    [closeCandidate, closeSheets, focusOnPoi, searchParams, setSearchParams],
  );

  const handleSelectCandidate = useCallback(
    (candidate: StagingCandidatePoint) => {
      setFollowing(false);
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
    if (fixTarget) handleCancelFixPosition();
    if (selected) handleClose();
    closeCandidate();
    setSheets(onlyMapSheet("filters"));
  }, [selected, handleClose, closeCandidate, fixTarget, handleCancelFixPosition]);

  const openSettings = useCallback(() => {
    if (fixTarget) handleCancelFixPosition();
    if (selected) handleClose();
    closeCandidate();
    setSheets(onlyMapSheet("settings"));
  }, [selected, handleClose, closeCandidate, fixTarget, handleCancelFixPosition]);

  const openList = useCallback(() => {
    if (fixTarget) handleCancelFixPosition();
    if (selected) handleClose();
    closeCandidate();
    setSheets(onlyMapSheet("list"));
  }, [selected, handleClose, closeCandidate, fixTarget, handleCancelFixPosition]);

  useEffect(() => {
    if (!showCandidates || !isAdmin) closeCandidate();
  }, [showCandidates, isAdmin, closeCandidate]);

  return (
    <div className="map-page map-shell" data-testid="map-page">
      <MapView
        pois={mapPois}
        candidates={candidatePoints}
        selectedId={selected?.properties.id ?? null}
        focusPoi={focusPoi}
        onSelect={handleSelect}
        onSelectCandidate={handleSelectCandidate}
        fixPosition={
          fixTarget
            ? {
                originalLat: fixTarget.poi.geometry.coordinates[1],
                originalLon: fixTarget.poi.geometry.coordinates[0],
                lat: fixTarget.lat,
                lon: fixTarget.lon,
              }
            : null
        }
        onFixPick={handleFixPick}
        userPosition={userPos}
        following={following}
        heading={heading}
        rotateMap={rotation.rotateMap}
        rotationLocked={rotation.rotationLocked}
        compassLabel={rotationLocked ? t("map.unlockRotation") : t("map.lockRotation")}
        onCompassToggle={handleRotationLockToggle}
        onUserDragStart={stopFollowing}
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
            onClick={handleLocatePress}
            active={following || geoLoading}
            pressed={following}
            className={geoLoading ? "floating-control--busy" : undefined}
            testId="locate-btn"
          />
          <FloatingControl
            label={t("map.rotateMap")}
            icon="compass"
            onClick={handleRotatePress}
            active={rotateMap}
            pressed={rotateMap}
            testId="rotate-map-button"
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
        stickyPoiError ||
        geoError ||
        userPos ||
        !rotateMap ||
        candidatePointsQuery.error ||
        fixSuccess ||
        (!isLoading && !stickyPoiError && zoom <= 8 && total > 0)) && (
        <div className="map-pills">
          {fixSuccess && (
            <div
              className="map-pill map-pill--success"
              data-testid="fix-position-success"
              role="status"
            >
              {fixSuccess}
            </div>
          )}
          {isLoading && (
            <div className="map-pill" data-testid="map-loading">
              {t("map.loadingPois")}
            </div>
          )}
          {stickyPoiError && (
            <div className="map-pill map-pill--error" data-testid="map-error" role="alert">
              {userMessage(stickyPoiError, t, "map.loadFailed")}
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
          {!rotateMap && (
            <div className="map-pill" data-testid="azimuth-badge">
              {t("map.azimuth", { deg: azimuth == null ? "--" : azimuth })}
            </div>
          )}
          {!isLoading && !stickyPoiError && zoom <= 8 && total > 0 && (
            <div className="map-pill" data-testid="cluster-hint">
              {t("map.clusterHint", { count: total })}
            </div>
          )}
        </div>
      )}

      <div className="map-attribution" data-testid="tiles-attribution">
        {t("map.orbitAttribution", { provider: activeProvider.attribution })}
      </div>

      {fixTarget && (
        <div
          className="fix-position-bar"
          data-testid="fix-position-bar"
          role="dialog"
          aria-label={t("detail.fixPosition")}
        >
          <p className="fix-position-bar__hint">{t("detail.fixPositionHint")}</p>
          <div className="fix-position-bar__coords" data-testid="fix-position-coords">
            {t("detail.fixPositionCoords", {
              lat: fixTarget.lat.toFixed(6),
              lon: fixTarget.lon.toFixed(6),
            })}
          </div>
          {fixError && (
            <div
              className="fix-position-bar__error"
              data-testid="fix-position-error"
              role="alert"
            >
              {fixError}
            </div>
          )}
          <div className="fix-position-bar__actions">
            <button
              type="button"
              className="btn btn--ghost btn--small"
              data-testid="fix-position-cancel"
              disabled={fixSaving}
              onClick={handleCancelFixPosition}
            >
              {t("detail.fixPositionCancel")}
            </button>
            <button
              type="button"
              className="btn btn--primary btn--small"
              data-testid="fix-position-save"
              disabled={!fixMoved || fixSaving}
              onClick={() => void handleSaveFixPosition()}
            >
              {fixSaving ? t("detail.fixPositionSaving") : t("detail.fixPositionSave")}
            </button>
          </div>
        </div>
      )}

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
        showTipsOnStartup={tipsPref.showTips}
        tipsSaving={tipsPref.saving}
        tipsError={tipsPref.error}
        onShowTipsOnStartupChange={(enabled) => {
          void tipsPref.setShowTips(enabled);
        }}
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
        poi={fixTarget ? null : selected}
        onClose={handleClose}
        userPosition={userPos}
        isCollected={selected ? visitedIds.has(selected.properties.id) : false}
        isAdmin={isAdmin}
        pointsValue={selected?.properties.points_value}
        onCollected={handleCollected}
        onFixPosition={handleStartFixPosition}
        onOpenSpring={handleOpenSpring}
      />

      <CandidateSheet
        candidate={selectedCandidate}
        onClose={closeCandidate}
        onApprove={() => void handleCandidateReview("approve")}
        onReject={() => void handleCandidateReview("reject")}
        busy={candidateBusy}
        error={candidateError}
      />

      <GeoPermissionDialog
        open={geoPermissionOpen}
        onRetry={handleGeoPermissionRetry}
        onClose={handleGeoPermissionClose}
      />
      <StartupTipsDialog
        open={tipsOpen}
        onClose={() => setTipsOpen(false)}
        showOnStartup={tipsPref.showTips}
        saving={tipsPref.saving}
        onShowOnStartupChange={(enabled) => {
          void tipsPref.setShowTips(enabled);
        }}
      />
    </div>
  );
}
