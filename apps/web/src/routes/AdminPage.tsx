import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { SOUTOK_LOGO_SVG } from "../assets/soutokLogo";
import { Icon } from "../components/Icon";
import { LanguageToggle, useI18n } from "../i18n/LanguageContext";
import {
  fetchMe,
  fetchPoiById,
  getCategory,
  getIngestStatus,
  listStaging,
  patchCategoryConfig,
  patchPoi,
  reviewStaging,
  runIngest,
  setPoiStatus,
  type Category,
  type IngestRunResult,
  type IngestStatusResponse,
  type MeResponse,
  type PoiFeature,
  type StagingItem,
} from "../lib/api";

function AdminTopbar() {
  const { t } = useI18n();
  return (
    <header className="admin-topbar">
      <Link to="/" className="admin-brand" title={t("nav.backToMap")}>
        <span
          className="admin-brand__mark"
          aria-hidden="true"
          dangerouslySetInnerHTML={{ __html: SOUTOK_LOGO_SVG }}
        />
        <span className="admin-brand__name">su-tu</span>
      </Link>
      <div className="admin-topbar__titles">
        <h1 className="admin-topbar__title">{t("admin.title")}</h1>
        <span className="admin-topbar__subtitle">{t("admin.stagingReview")}</span>
      </div>
      <div className="admin-topbar__actions">
        <Link
          to="/"
          className="icon-button"
          data-testid="admin-back"
          aria-label={t("nav.backToMap")}
          title={t("nav.backToMap")}
        >
          <Icon name="arrow-left" />
        </Link>
        <LanguageToggle />
      </div>
    </header>
  );
}

export function AdminPage() {
  const { t } = useI18n();
  const [me, setMe] = useState<MeResponse | null>(null);
  const [meLoading, setMeLoading] = useState(true);
  const [unauthenticated, setUnauthenticated] = useState(false);
  const [items, setItems] = useState<StagingItem[]>([]);
  const [listLoading, setListLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [movePoiId, setMovePoiId] = useState("1");
  const [movePoi, setMovePoi] = useState<PoiFeature | null>(null);
  const [moveLat, setMoveLat] = useState("50.11");
  const [moveLon, setMoveLon] = useState("14.61");
  const [moveLoading, setMoveLoading] = useState(false);
  const [moveSaving, setMoveSaving] = useState(false);
  const [moveSuccess, setMoveSuccess] = useState<string | null>(null);
  const [moveError, setMoveError] = useState<string | null>(null);
  const [statusPoiId, setStatusPoiId] = useState("2");
  const [statusPoi, setStatusPoi] = useState<PoiFeature | null>(null);
  const [statusLoading, setStatusLoading] = useState(false);
  const [statusSaving, setStatusSaving] = useState(false);
  const [statusSuccess, setStatusSuccess] = useState<string | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [ingestStatus, setIngestStatus] = useState<IngestStatusResponse | null>(null);
  const [ingestStatusLoading, setIngestStatusLoading] = useState(false);
  const [ingestLimit, setIngestLimit] = useState("20");
  const [ingestSource, setIngestSource] = useState("all");
  const [ingestRunning, setIngestRunning] = useState(false);
  const [ingestResult, setIngestResult] = useState<IngestRunResult | null>(null);
  const [ingestSuccess, setIngestSuccess] = useState<string | null>(null);
  const [ingestError, setIngestError] = useState<string | null>(null);
  const [catSlug, setCatSlug] = useState("pramen");
  const [category, setCategory] = useState<Category | null>(null);
  const [catRadius, setCatRadius] = useState("30");
  const [catAccuracy, setCatAccuracy] = useState("50");
  const [catLoading, setCatLoading] = useState(false);
  const [catSaving, setCatSaving] = useState(false);
  const [catResult, setCatResult] = useState<Category | null>(null);
  const [catSuccess, setCatSuccess] = useState<string | null>(null);
  const [catError, setCatError] = useState<string | null>(null);

  const loadStaging = useCallback(async () => {
    setListLoading(true);
    try {
      const data = await listStaging("pending", 50, 0);
      setItems(data.items);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setListLoading(false);
    }
  }, []);

  const loadIngestStatus = useCallback(async () => {
    setIngestStatusLoading(true);
    try {
      const data = await getIngestStatus();
      setIngestStatus(data);
    } catch (e) {
      setIngestError((e as Error).message);
    } finally {
      setIngestStatusLoading(false);
    }
  }, []);

  const loadCategory = useCallback(async () => {
    setCatError(null);
    setCatSuccess(null);
    setCatLoading(true);
    try {
      const slug = catSlug.trim() === "" ? "pramen" : catSlug.trim();
      const data = await getCategory(slug);
      setCategory(data);
      const cfg = (data.config ?? {}) as Record<string, unknown>;
      if (cfg["default_radius_m"] != null) setCatRadius(String(cfg["default_radius_m"]));
      if (cfg["max_accuracy_m"] != null) setCatAccuracy(String(cfg["max_accuracy_m"]));
    } catch (e) {
      setCategory(null);
      setCatResult(null);
      setCatError((e as Error).message);
    } finally {
      setCatLoading(false);
    }
  }, [catSlug]);

  const handleCategorySave = useCallback(async () => {
    setCatError(null);
    setCatSuccess(null);
    setCatSaving(true);
    try {
      const slug = catSlug.trim() === "" ? "pramen" : catSlug.trim();
      const config: Record<string, unknown> = {};
      const radiusRaw = catRadius.trim();
      const accuracyRaw = catAccuracy.trim();
      if (radiusRaw !== "") {
        const n = Number(radiusRaw);
        if (!Number.isFinite(n)) throw new Error(`Invalid default_radius_m ${catRadius}`);
        config["default_radius_m"] = n;
      }
      if (accuracyRaw !== "") {
        const n = Number(accuracyRaw);
        if (!Number.isFinite(n)) throw new Error(`Invalid max_accuracy_m ${catAccuracy}`);
        config["max_accuracy_m"] = n;
      }
      // patch config then refetch current config via getCategory
      const patched = await patchCategoryConfig(slug, config);
      setCatResult(patched);
      const fresh = await getCategory(slug);
      setCategory(fresh);
      const freshCfg = (fresh.config ?? {}) as Record<string, unknown>;
      if (freshCfg["default_radius_m"] != null)
        setCatRadius(String(freshCfg["default_radius_m"]));
      if (freshCfg["max_accuracy_m"] != null)
        setCatAccuracy(String(freshCfg["max_accuracy_m"]));
      setCatSuccess(t("admin.categoryUpdated", { slug }));
    } catch (e) {
      setCatResult(null);
      setCatError((e as Error).message);
    } finally {
      setCatSaving(false);
    }
  }, [catSlug, catRadius, catAccuracy, t]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const data = await fetchMe();
        if (cancelled) return;
        setMe(data);
        setUnauthenticated(false);
        if (data.role === "admin") {
          await loadStaging();
          await loadIngestStatus();
        }
      } catch {
        if (cancelled) return;
        setMe(null);
        setUnauthenticated(true);
      } finally {
        if (!cancelled) setMeLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [loadStaging, loadIngestStatus]);

  const handleReview = useCallback(
    async (id: number, action: "approve" | "reject") => {
      setError(null);
      setBusyId(id);
      try {
        await reviewStaging(id, action);
        await loadStaging();
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setBusyId(null);
      }
    },
    [loadStaging],
  );

  const loadMovePoi = useCallback(async () => {
    setMoveError(null);
    setMoveSuccess(null);
    setMoveLoading(true);
    try {
      const id = Number(movePoiId);
      if (!Number.isFinite(id)) {
        throw new Error(`Invalid poi id ${movePoiId}`);
      }
      const poi = await fetchPoiById(id);
      setMovePoi(poi);
      const coords = poi.geometry?.coordinates;
      if (Array.isArray(coords) && coords.length >= 2) {
        setMoveLon(String(coords[0]));
        setMoveLat(String(coords[1]));
      }
    } catch (e) {
      setMovePoi(null);
      setMoveError((e as Error).message);
    } finally {
      setMoveLoading(false);
    }
  }, [movePoiId]);

  const handleMove = useCallback(async () => {
    setMoveError(null);
    setMoveSuccess(null);
    setMoveSaving(true);
    try {
      const id = Number(movePoiId);
      if (!Number.isFinite(id)) {
        throw new Error(`Invalid poi id ${movePoiId}`);
      }
      const lat = Number(moveLat);
      const lon = Number(moveLon);
      await patchPoi(id, { lat, lon });
      const fresh = await fetchPoiById(id);
      setMovePoi(fresh);
      setMoveSuccess(t("detail.movedTo", { id, lat, lon }));
    } catch (e) {
      setMoveError((e as Error).message);
    } finally {
      setMoveSaving(false);
    }
  }, [movePoiId, moveLat, moveLon]);

  const loadStatusPoi = useCallback(async () => {
    setStatusError(null);
    setStatusSuccess(null);
    setStatusLoading(true);
    try {
      const id = Number(statusPoiId);
      if (!Number.isFinite(id)) {
        throw new Error(`Invalid poi id ${statusPoiId}`);
      }
      const poi = await fetchPoiById(id);
      setStatusPoi(poi);
    } catch (e) {
      setStatusPoi(null);
      setStatusError((e as Error).message);
    } finally {
      setStatusLoading(false);
    }
  }, [statusPoiId]);

  const handleStatusChange = useCallback(
    async (status: "published" | "hidden") => {
      setStatusError(null);
      setStatusSuccess(null);
      setStatusSaving(true);
      try {
        const id = Number(statusPoiId);
        if (!Number.isFinite(id)) {
          throw new Error(`Invalid poi id ${statusPoiId}`);
        }
        await setPoiStatus(id, status);
        const fresh = await fetchPoiById(id);
        setStatusPoi(fresh);
        if (status === "hidden") {
          setStatusSuccess(t("detail.hiddenMsg", { id }));
        } else {
          setStatusSuccess(t("detail.restoredMsg", { id }));
        }
      } catch (e) {
        setStatusError((e as Error).message);
      } finally {
        setStatusSaving(false);
      }
    },
    [statusPoiId],
  );

  const parseIngestLimit = (raw: string): number | undefined => {
    const trimmed = raw.trim();
    if (trimmed === "") return undefined;
    const n = Number(trimmed);
    return n;
  };

  const handleIngestDryRun = useCallback(async () => {
    setIngestError(null);
    setIngestSuccess(null);
    setIngestRunning(true);
    try {
      const limit = parseIngestLimit(ingestLimit);
      const source = ingestSource.trim() === "" ? "all" : ingestSource.trim();
      // dry-run preview builds the diff with no DB write and no refetch of pending list
      const data = await runIngest({
        limit,
        source,
        dry_run: true,
        "dry-run": true,
        dryRun: true,
      });
      setIngestResult(data);
      setIngestSuccess(
        `Dry-run preview: ${data.stats.kept} kept (${data.stats.raw} raw, ${data.stats.filtered} filtered, ${data.stats.deduped} deduped)`,
      );
    } catch (e) {
      setIngestResult(null);
      setIngestError((e as Error).message);
    } finally {
      setIngestRunning(false);
    }
  }, [ingestLimit, ingestSource]);

  const handleIngestApply = useCallback(async () => {
    setIngestError(null);
    setIngestSuccess(null);
    setIngestRunning(true);
    try {
      const limit = parseIngestLimit(ingestLimit);
      const source = ingestSource.trim() === "" ? "all" : ingestSource.trim();
      // apply writes to staging then refetches status counts
      const data = await runIngest({
        limit,
        source,
        dry_run: false,
        "dry-run": false,
        dryRun: false,
      });
      setIngestResult(data);
      await loadIngestStatus();
      setIngestSuccess(`Ingest applied: ${data.inserted} inserted from source ${source}`);
    } catch (e) {
      setIngestResult(null);
      setIngestError((e as Error).message);
    } finally {
      setIngestRunning(false);
    }
  }, [ingestLimit, ingestSource, loadIngestStatus]);

  if (meLoading) {
    return (
      <div className="admin-shell">
        <AdminTopbar />
        <div className="admin-gate">
          <p className="admin-gate__text">{t("common.loading")}</p>
        </div>
      </div>
    );
  }

  if (unauthenticated || !me) {
    return (
      <div className="admin-shell">
        <AdminTopbar />
        <div className="admin-gate">
          <section className="admin-card">
            <h2 className="admin-card__title">{t("admin.title")}</h2>
            <p className="admin-gate__text">
              {t("admin.loginToContinue")}{" "}
              <Link to="/profile" className="admin-gate__link">
                {t("nav.login")}
              </Link>
            </p>
          </section>
        </div>
      </div>
    );
  }

  if (me.role !== "admin") {
    return (
      <div className="admin-shell">
        <AdminTopbar />
        <div className="admin-gate">
          <section className="admin-card">
            <h2 className="admin-card__title">{t("admin.title")}</h2>
            <div className="admin-alert admin-alert--error" data-testid="admin-denied" role="alert">
              {t("admin.accessDenied")}
            </div>
            <p className="admin-gate__text">
              <Link to="/" className="admin-gate__link">
                {t("nav.backToMap")}
              </Link>
            </p>
          </section>
        </div>
      </div>
    );
  }

  return (
    <div className="admin-shell" data-testid="admin-page">
      <AdminTopbar />
      <main className="admin-main">
        {error && (
          <div className="admin-alert admin-alert--error" data-testid="admin-error" role="alert">
            {error}
          </div>
        )}
        <div className="admin-grid">
          <section className="admin-card admin-card--wide">
            <div className="admin-card__head">
              <span className="admin-card__icon">
                <Icon name="list" size={20} />
              </span>
              <h2 className="admin-card__title">{t("admin.stagingReview")}</h2>
            </div>
            {listLoading && items.length === 0 ? (
              <p className="admin-empty">{t("admin.loadingStaging")}</p>
            ) : items.length === 0 ? (
              <>
                <ul data-testid="staging-list" className="admin-staging-list" />
                <p className="admin-empty">{t("admin.noPending")}</p>
              </>
            ) : (
              <ul data-testid="staging-list" className="admin-staging-list">
                {items.map((item) => (
                  <li
                    key={item.id}
                    data-testid={`staging-row-${item.id}`}
                    className="admin-staging-row"
                  >
                    <div className="admin-staging-row__main">
                      <strong className="admin-staging-row__name">{item.name}</strong>
                      <div className="admin-staging-row__meta">
                        <span className="admin-badge">{item.category_slug}</span>
                        <span className={`admin-badge admin-badge--${item.confidence}`}>
                          {item.confidence}
                        </span>
                        <span>
                          {item.lat}, {item.lon}
                        </span>
                      </div>
                    </div>
                    <div className="admin-staging-row__actions">
                      <button
                        type="button"
                        className="btn btn--primary"
                        data-testid={`approve-${item.id}`}
                        disabled={busyId === item.id}
                        onClick={() => void handleReview(item.id, "approve")}
                      >
                        <Icon name="check" size={18} />
                        {t("admin.approve")}
                      </button>
                      <button
                        type="button"
                        className="btn btn--secondary"
                        data-testid={`reject-${item.id}`}
                        disabled={busyId === item.id}
                        onClick={() => void handleReview(item.id, "reject")}
                      >
                        <Icon name="close" size={18} />
                        {t("admin.reject")}
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section
            className="admin-card"
            data-testid="move-pin-section"
            data-testid-admin-move="admin-move-section"
          >
            <div className="admin-card__head">
              <span className="admin-card__icon">
                <Icon name="locate" size={20} />
              </span>
              <h2 className="admin-card__title">{t("admin.movePin")}</h2>
            </div>
            <p className="admin-card__hint">{t("admin.moveDesc")}</p>
            <div className="admin-form">
              <label className="admin-field">
                <span className="admin-field__label">{t("admin.poiId")}</span>
                <input
                  className="input"
                  data-testid="move-poi-id"
                  value={movePoiId}
                  onChange={(e) => setMovePoiId(e.target.value)}
                  inputMode="numeric"
                />
              </label>
              <button
                type="button"
                className="btn btn--secondary admin-form__action"
                data-testid="move-load"
                disabled={moveLoading}
                onClick={() => void loadMovePoi()}
              >
                <Icon name="search" size={18} />
                {moveLoading ? t("common.loading") : t("admin.loadPoi")}
              </button>
            </div>
            {movePoi && (
              <div data-testid="move-current" className="admin-current">
                {t("admin.current", {
                  value: `${movePoi.geometry.coordinates[1]}, ${movePoi.geometry.coordinates[0]} - ${movePoi.properties.name} (id ${movePoi.properties.id})`,
                })}
              </div>
            )}
            <div className="admin-form">
              <label className="admin-field">
                <span className="admin-field__label">{t("admin.newLat")}</span>
                <input
                  className="input"
                  data-testid="move-lat"
                  value={moveLat}
                  onChange={(e) => setMoveLat(e.target.value)}
                  inputMode="decimal"
                  placeholder="50.11"
                />
              </label>
              <label className="admin-field">
                <span className="admin-field__label">{t("admin.newLon")}</span>
                <input
                  className="input"
                  data-testid="move-lon"
                  value={moveLon}
                  onChange={(e) => setMoveLon(e.target.value)}
                  inputMode="decimal"
                  placeholder="14.61"
                />
              </label>
              <button
                type="button"
                className="btn btn--primary admin-form__action"
                data-testid="move-submit"
                disabled={moveSaving}
                onClick={() => void handleMove()}
              >
                <Icon name="locate" size={18} />
                {moveSaving ? t("admin.moving") : t("admin.movePinBtn")}
              </button>
            </div>
            {moveSuccess && (
              <div className="admin-note admin-note--success" data-testid="move-success" role="status">
                {moveSuccess}
              </div>
            )}
            {moveError && (
              <div
                className="admin-note admin-note--error"
                data-testid="move-error"
                data-testid-admin-move-error="admin-move-error"
                role="alert"
              >
                {moveError}
              </div>
            )}
          </section>

          <section
            className="admin-card"
            data-testid="status-section"
            data-testid-poi-status="poi-status-section"
            data-testid-admin-status="admin-status-section"
          >
            <div className="admin-card__head">
              <span className="admin-card__icon">
                <Icon name="minus" size={20} />
              </span>
              <h2 className="admin-card__title">{t("admin.hideRestore")}</h2>
            </div>
            <p className="admin-card__hint">{t("admin.hideDesc")}</p>
            <div className="admin-form">
              <label className="admin-field">
                <span className="admin-field__label">{t("admin.poiId")}</span>
                <input
                  className="input"
                  data-testid="status-poi-id"
                  value={statusPoiId}
                  onChange={(e) => setStatusPoiId(e.target.value)}
                  inputMode="numeric"
                />
              </label>
              <button
                type="button"
                className="btn btn--secondary admin-form__action"
                data-testid="status-load"
                disabled={statusLoading}
                onClick={() => void loadStatusPoi()}
              >
                <Icon name="search" size={18} />
                {statusLoading ? t("common.loading") : t("admin.loadPoi")}
              </button>
            </div>
            {statusPoi && (
              <div data-testid="status-current" className="admin-current">
                {t("admin.current", {
                  value: `${statusPoi.properties.status} - ${statusPoi.properties.name} (id ${statusPoi.properties.id})`,
                })}
              </div>
            )}
            <div className="admin-form">
              <button
                type="button"
                className="btn btn--secondary admin-form__action"
                data-testid="status-hide"
                disabled={statusSaving}
                onClick={() => void handleStatusChange("hidden")}
              >
                <Icon name="minus" size={18} />
                {statusSaving ? t("admin.saving") : t("admin.hide")}
              </button>
              <button
                type="button"
                className="btn btn--primary admin-form__action"
                data-testid="status-restore"
                disabled={statusSaving}
                onClick={() => void handleStatusChange("published")}
              >
                <Icon name="plus" size={18} />
                {statusSaving ? t("admin.saving") : t("admin.restore")}
              </button>
            </div>
            {statusSuccess && (
              <div
                className="admin-note admin-note--success"
                data-testid="status-success"
                role="status"
              >
                {statusSuccess}
              </div>
            )}
            {statusError && (
              <div
                className="admin-note admin-note--error"
                data-testid="status-error"
                data-testid-admin-status-error="admin-status-error"
                role="alert"
              >
                {statusError}
              </div>
            )}
          </section>

          <section
            className="admin-card admin-card--wide"
            data-testid="ingest-section"
            data-testid-admin-ingest="admin-ingest-section"
            data-testid-ingest="ingest-section"
          >
            <div className="admin-card__head">
              <span className="admin-card__icon">
                <Icon name="refresh" size={20} />
              </span>
              <h2 className="admin-card__title">{t("admin.ingestTitle")}</h2>
            </div>
            <p className="admin-card__hint">{t("admin.ingestDesc")}</p>
            <div className="admin-form">
              <button
                type="button"
                className="btn btn--secondary admin-form__action"
                data-testid="ingest-status-refresh"
                disabled={ingestStatusLoading}
                onClick={() => void loadIngestStatus()}
              >
                <Icon name="refresh" size={18} />
                {ingestStatusLoading ? t("common.loading") : t("admin.refreshCounts")}
              </button>
            </div>
            {ingestStatusLoading && !ingestStatus ? (
              <p className="admin-empty">{t("admin.loadingCounts")}</p>
            ) : ingestStatus ? (
              <div data-testid="ingest-status" className="admin-scroll">
                Pending: {ingestStatus.pending}, Approved: {ingestStatus.approved}, Rejected:{" "}
                {ingestStatus.rejected}, Total: {ingestStatus.total} - high:{" "}
                {ingestStatus.by_confidence.high}, medium: {ingestStatus.by_confidence.medium}, low:{" "}
                {ingestStatus.by_confidence.low}
                {ingestStatus.last_run
                  ? ` - last run ${ingestStatus.last_run.mode} inserted ${ingestStatus.last_run.inserted} at ${ingestStatus.last_run.at}`
                  : " - no runs yet"}
              </div>
            ) : (
              <div data-testid="ingest-status" className="admin-scroll">
                {t("admin.noCounts")}
              </div>
            )}
            <div className="admin-form">
              <label className="admin-field">
                <span className="admin-field__label">{t("admin.limit")}</span>
                <input
                  className="input"
                  data-testid="ingest-limit"
                  value={ingestLimit}
                  onChange={(e) => setIngestLimit(e.target.value)}
                  inputMode="numeric"
                  placeholder="20"
                />
              </label>
              <label className="admin-field">
                <span className="admin-field__label">{t("admin.source")}</span>
                <input
                  className="input"
                  data-testid="ingest-source"
                  value={ingestSource}
                  onChange={(e) => setIngestSource(e.target.value)}
                  placeholder="all"
                />
              </label>
              <button
                type="button"
                className="btn btn--secondary admin-form__action"
                data-testid="ingest-dry-run"
                data-testid-ingest-preview="ingest-preview"
                disabled={ingestRunning}
                onClick={() => void handleIngestDryRun()}
              >
                <Icon name="play" size={18} />
                {ingestRunning ? t("admin.running") : t("admin.dryRun")}
              </button>
              <button
                type="button"
                className="btn btn--primary admin-form__action"
                data-testid="ingest-apply"
                data-testid-ingest-run="ingest-run"
                disabled={ingestRunning}
                onClick={() => void handleIngestApply()}
              >
                <Icon name="check" size={18} />
                {ingestRunning ? t("admin.running") : t("admin.apply")}
              </button>
            </div>
            {ingestResult && (
              <div data-testid="ingest-result" className="admin-scroll">
                Mode: {ingestResult.mode}, kept: {ingestResult.stats.kept} (raw{" "}
                {ingestResult.stats.raw}, filtered {ingestResult.stats.filtered}, deduped{" "}
                {ingestResult.stats.deduped}), inserted: {ingestResult.inserted}, high:{" "}
                {ingestResult.confidence.high}, medium: {ingestResult.confidence.medium}, low:{" "}
                {ingestResult.confidence.low}
              </div>
            )}
            {ingestSuccess && (
              <div
                className="admin-note admin-note--success"
                data-testid="ingest-success"
                role="status"
              >
                {ingestSuccess}
              </div>
            )}
            {ingestError && (
              <div
                className="admin-note admin-note--error"
                data-testid="ingest-error"
                data-testid-admin-ingest-error="admin-ingest-error"
                role="alert"
              >
                {ingestError}
              </div>
            )}
          </section>

          <section
            className="admin-card admin-card--wide"
            data-testid="category-section"
            data-testid-category="category-section"
            data-testid-admin-category="admin-category-section"
            data-testid-config="config-section"
            data-testid-category-config="category-config-section"
          >
            <div className="admin-card__head">
              <span className="admin-card__icon">
                <Icon name="gear" size={20} />
              </span>
              <h2 className="admin-card__title">{t("admin.categoryTitle")}</h2>
            </div>
            <p className="admin-card__hint">{t("admin.categoryDesc")}</p>
            <div className="admin-form">
              <label className="admin-field">
                <span className="admin-field__label">{t("admin.categorySlug")}</span>
                <input
                  className="input"
                  data-testid="category-slug"
                  data-testid-category-slug="category-slug"
                  value={catSlug}
                  onChange={(e) => setCatSlug(e.target.value)}
                  placeholder="pramen"
                />
              </label>
              <button
                type="button"
                className="btn btn--secondary admin-form__action"
                data-testid="category-load"
                disabled={catLoading}
                onClick={() => void loadCategory()}
              >
                <Icon name="search" size={18} />
                {catLoading ? t("common.loading") : t("admin.loadConfig")}
              </button>
            </div>
            {category && (
              <div
                data-testid="category-current"
                data-testid-category-current="category-current"
                className="admin-current"
              >
                {t("admin.current", {
                  value: `${category.slug} - default_radius_m ${String((category.config as Record<string, unknown>)?.["default_radius_m"] ?? "")}, max_accuracy_m ${String((category.config as Record<string, unknown>)?.["max_accuracy_m"] ?? "")}`,
                })}
              </div>
            )}
            {category && (
              <pre data-testid="category-config" className="admin-code">
                {JSON.stringify(category.config)}
              </pre>
            )}
            <div className="admin-form">
              <label className="admin-field">
                <span className="admin-field__label">{t("admin.defaultRadius")}</span>
                <input
                  className="input"
                  data-testid="category-radius"
                  data-testid-category-radius="category-radius"
                  data-testid-default-radius="category-default-radius"
                  data-testid-category-default-radius="category-default-radius"
                  value={catRadius}
                  onChange={(e) => setCatRadius(e.target.value)}
                  inputMode="numeric"
                  placeholder="30"
                />
              </label>
              <label className="admin-field">
                <span className="admin-field__label">{t("admin.maxAccuracy")}</span>
                <input
                  className="input"
                  data-testid="category-accuracy"
                  data-testid-category-accuracy="category-accuracy"
                  data-testid-max-accuracy="category-max-accuracy"
                  data-testid-category-max-accuracy="category-max-accuracy"
                  value={catAccuracy}
                  onChange={(e) => setCatAccuracy(e.target.value)}
                  inputMode="numeric"
                  placeholder="50"
                />
              </label>
              <button
                type="button"
                className="btn btn--primary admin-form__action"
                data-testid="category-save"
                data-testid-category-save="category-save"
                data-testid-category-submit="category-submit"
                data-testid-category-patch="category-patch"
                disabled={catSaving}
                onClick={() => void handleCategorySave()}
              >
                <Icon name="save" size={18} />
                {catSaving ? t("admin.saving") : t("admin.saveConfig")}
              </button>
            </div>
            {catResult && (
              <div
                data-testid="category-result"
                data-testid-category-result="category-result"
                data-testid-config-result="config-result"
                className="admin-scroll"
              >
                Result: {catResult.slug} - {JSON.stringify(catResult.config)}
              </div>
            )}
            {catSuccess && (
              <div
                className="admin-note admin-note--success"
                data-testid="category-success"
                data-testid-category-success="category-success"
                data-testid-config-success="config-success"
                role="status"
              >
                {catSuccess}
              </div>
            )}
            {catError && (
              <div
                className="admin-note admin-note--error"
                data-testid="category-error"
                data-testid-category-error="category-error"
                data-testid-config-error="config-error"
                data-testid-admin-category-error="admin-category-error"
                role="alert"
              >
                {catError}
              </div>
            )}
          </section>
        </div>
      </main>
    </div>
  );
}
