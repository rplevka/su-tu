import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { MapView } from "../components/MapView";
import { BottomSheet } from "../components/BottomSheet";
import { FilterBar, type CollectedFilter } from "../components/FilterBar";
import { usePois } from "../hooks/usePois";
import { useInvalidateVisits, useVisits } from "../hooks/useVisits";
import { useGeolocation } from "../hooks/useGeolocation";
import type { PoiFeature, VisitSuccess } from "../lib/api";
import { isAuthenticated } from "../lib/api";
import { filterPoisByCategory, filterPoisByCollected } from "../lib/clustering";
import { getActiveProvider } from "../lib/mapProviders";

export function MapPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const category = searchParams.get("category"); // soutok | pramen | null
  const collectedParam = (searchParams.get("collected") as CollectedFilter | null) ?? "all";
  const search = searchParams.get("q") ?? searchParams.get("search") ?? "";
  const poiParam = searchParams.get("poi");

  const [bbox, setBbox] = useState<string | null>(null);
  const [selected, setSelected] = useState<PoiFeature | null>(null);

  const collected: CollectedFilter = ["all", "collected", "not_collected"].includes(collectedParam)
    ? collectedParam
    : "all";

  const { data: poisData, isLoading, error } = usePois({
    bbox,
    category: category ?? undefined,
    search: search || undefined,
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

  // Filter client-side for category + collected via shared clustering
  // helpers so launch-volume behavior is covered without network calls.
  // Server already filters by category, client re-applies for safety.
  const allFeatures = poisData?.features ?? [];
  const filteredFeatures = useMemo(() => {
    const byCategory = filterPoisByCategory(allFeatures, category);
    return filterPoisByCollected(byCategory, collected, authed ? visitedIds : null);
  }, [allFeatures, category, collected, authed, visitedIds]);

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
    (newBbox: string) => {
      setBbox(newBbox);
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
        <span className="map-header__subtitle">soutoky & prameny</span>
        <nav className="map-header__nav">
          <Link to="/profile" className="map-header__link" data-testid="nav-profile">
            Profile
          </Link>
          <Link to="/about" className="map-header__link">
            About
          </Link>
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

      <div className="map-wrapper">
        <MapView
          pois={filteredFeatures}
          selectedId={selected?.properties.id ?? null}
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
            title={geoError ?? "Locate me"}
            data-testid="locate-btn"
          >
            {geoLoading ? "…" : "◎ Locate"}
          </button>
          {geoError && <span className="locate-error">{geoError}</span>}
          {userPos && (
            <span className="locate-accuracy">
              ±{userPos.accuracy.toFixed(0)} m
            </span>
          )}
        </div>

        {isLoading && <div className="map-loading">Loading POIs…</div>}
        {error && <div className="map-error">Failed to load POIs: {(error as Error).message}</div>}

        <BottomSheet
          poi={selected}
          onClose={handleClose}
          userPosition={userPos}
          isCollected={selected ? visitedIds.has(selected.properties.id) : false}
          onCollected={handleCollected}
        />
      </div>

      <footer className="map-footer">
        <span data-testid="tiles-attribution">
          {activeProvider.attribution} · DIBAVOD · ČGS
        </span>
        <span>
          POIs: GeoJSON via <code>GET /pois?bbox=</code> clustered with supercluster · filters in URL for sharing
        </span>
      </footer>
    </div>
  );
}
