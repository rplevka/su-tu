import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import type { I18nKey } from "@su-tu/shared";
import { useI18n } from "../i18n/LanguageContext";
import { UserError, userMessage } from "../lib/errors";
import { AdminMovePinMap } from "../components/AdminMovePinMap";
import { AdminReviewMap } from "../components/AdminReviewMap";
import { AdminUsersPanel } from "../components/AdminUsersPanel";
import { SOUTOK_LOGO_SVG } from "../assets/soutokLogo";
import {
  createInvitation,
  fetchMe,
  fetchPoiById,
  getCategory,
  getIngestStatus,
  listInvitations,
  listStaging,
  patchCategoryConfig,
  patchPoi,
  reviewStaging,
  revokeInvitation,
  runIngest,
  setPoiStatus,
  type Category,
  type IngestRunResult,
  type IngestStatusResponse,
  type InvitationCreated,
  type InvitationItem,
  type InvitationStatus,
  type InvitationStatusFilter,
  type MeResponse,
  type PoiFeature,
  type StagingItem,
} from "../lib/api";

const INVITATION_STATUS_KEYS: Record<InvitationStatus, I18nKey> = {
  pending: "admin.invitationStatusPending",
  used: "admin.invitationStatusUsed",
  revoked: "admin.invitationStatusRevoked",
  expired: "admin.invitationStatusExpired",
};

/** Localized label for both the status filter options and the table cells. */
function invitationStatusLabel(t: (key: I18nKey) => string, status: InvitationStatus): string {
  return t(INVITATION_STATUS_KEYS[status]);
}

export function AdminPage() {
  const { t } = useI18n();
  const [searchParams] = useSearchParams();
  const movePoiParam = searchParams.get("movePoi");
  const initialMovePoiId =
    movePoiParam && /^\d+$/.test(movePoiParam) ? movePoiParam : "1";
  const [me, setMe] = useState<MeResponse | null>(null);
  const [meLoading, setMeLoading] = useState(true);
  const [unauthenticated, setUnauthenticated] = useState(false);
  const [items, setItems] = useState<StagingItem[]>([]);
  const [listLoading, setListLoading] = useState(false);
  const [stagingNameInput, setStagingNameInput] = useState("");
  const [stagingNameFilter, setStagingNameFilter] = useState("");
  const stagingNameRef = useRef("");
  const stagingRequestRef = useRef(0);
  const [selectedStagingId, setSelectedStagingId] = useState<number | null>(null);
  const [stagingPositions, setStagingPositions] = useState<
    Record<number, { lat: number; lon: number }>
  >({});
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [movePoiId, setMovePoiId] = useState(initialMovePoiId);
  const initialMovePoiLoadedRef = useRef<string | null>(null);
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
  const [catBasePoints, setCatBasePoints] = useState("100");
  const [catCooldownDays, setCatCooldownDays] = useState("30");
  const [catRevisitPct, setCatRevisitPct] = useState("25");
  const [catRevisitCap, setCatRevisitCap] = useState("4");
  const [catLoading, setCatLoading] = useState(false);
  const [catSaving, setCatSaving] = useState(false);
  const [catResult, setCatResult] = useState<Category | null>(null);
  const [catSuccess, setCatSuccess] = useState<string | null>(null);
  const [catError, setCatError] = useState<string | null>(null);
  const [invFilter, setInvFilter] = useState<InvitationStatusFilter>("all");
  const [invitations, setInvitations] = useState<InvitationItem[]>([]);
  const [invListLoading, setInvListLoading] = useState(false);
  const [invRole, setInvRole] = useState<"user" | "admin">("user");
  const [invEmail, setInvEmail] = useState("");
  const [invDays, setInvDays] = useState("7");
  const [invNote, setInvNote] = useState("");
  const [invCreating, setInvCreating] = useState(false);
  const [invCreated, setInvCreated] = useState<InvitationCreated | null>(null);
  const [invCopied, setInvCopied] = useState(false);
  const [invBusyId, setInvBusyId] = useState<number | null>(null);
  const [invSuccess, setInvSuccess] = useState<string | null>(null);
  const [invError, setInvError] = useState<string | null>(null);

  const loadStaging = useCallback(
    async (nameOverride?: string) => {
      const name = (nameOverride ?? stagingNameRef.current).trim();
      const requestId = ++stagingRequestRef.current;
      setListLoading(true);
      try {
        const data = await listStaging("pending", 50, 0, name);
        if (requestId !== stagingRequestRef.current) return;
        setItems(data.items);
      } catch (e) {
        if (requestId !== stagingRequestRef.current) return;
        setError(userMessage(e, t));
      } finally {
        if (requestId === stagingRequestRef.current) setListLoading(false);
      }
    },
    [t],
  );

  const applyStagingNameFilter = useCallback(
    (value: string) => {
      const next = value.trim();
      if (next === stagingNameRef.current) return;
      stagingNameRef.current = next;
      setStagingNameFilter(next);
      void loadStaging(next);
    },
    [loadStaging],
  );

  const handleStagingFilterSubmit = useCallback(
    (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      applyStagingNameFilter(stagingNameInput);
    },
    [applyStagingNameFilter, stagingNameInput],
  );

  const clearStagingNameFilter = useCallback(() => {
    setStagingNameInput("");
    applyStagingNameFilter("");
  }, [applyStagingNameFilter]);

  useEffect(() => {
    if (me?.role !== "admin") return;
    const timer = window.setTimeout(() => applyStagingNameFilter(stagingNameInput), 300);
    return () => window.clearTimeout(timer);
  }, [stagingNameInput, me, applyStagingNameFilter]);

  useEffect(() => {
    setSelectedStagingId((current) => {
      if (items.length === 0) return null;
      if (current != null && items.some((item) => item.id === current)) return current;
      return items[0].id;
    });
  }, [items]);

  const loadIngestStatus = useCallback(async () => {
    setIngestStatusLoading(true);
    try {
      const data = await getIngestStatus();
      setIngestStatus(data);
    } catch (e) {
      setIngestError(userMessage(e, t));
    } finally {
      setIngestStatusLoading(false);
    }
  }, [t]);

  const loadInvitations = useCallback(async () => {
    setInvListLoading(true);
    setInvError(null);
    try {
      const data = await listInvitations({ status: invFilter, limit: 50, offset: 0 });
      setInvitations(data.items);
    } catch (e) {
      setInvError(userMessage(e, t));
    } finally {
      setInvListLoading(false);
    }
  }, [invFilter, t]);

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
      if (cfg["base_points"] != null) setCatBasePoints(String(cfg["base_points"]));
      if (cfg["revisit_cooldown_days"] != null)
        setCatCooldownDays(String(cfg["revisit_cooldown_days"]));
      if (cfg["revisit_points_pct"] != null)
        setCatRevisitPct(String(cfg["revisit_points_pct"]));
      if (cfg["max_paid_revisits_per_year"] != null)
        setCatRevisitCap(String(cfg["max_paid_revisits_per_year"]));
    } catch (e) {
      setCategory(null);
      setCatResult(null);
      setCatError(userMessage(e, t));
    } finally {
      setCatLoading(false);
    }
  }, [catSlug, t]);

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
        if (!Number.isFinite(n)) throw new UserError("error.invalidNumber", { field: "default_radius_m" });
        config["default_radius_m"] = n;
      }
      if (accuracyRaw !== "") {
        const n = Number(accuracyRaw);
        if (!Number.isFinite(n)) throw new UserError("error.invalidNumber", { field: "max_accuracy_m" });
        config["max_accuracy_m"] = n;
      }
      const basePointsRaw = catBasePoints.trim();
      if (basePointsRaw !== "") {
        const n = Number(basePointsRaw);
        if (!Number.isFinite(n)) throw new UserError("error.invalidNumber", { field: "base_points" });
        config["base_points"] = n;
      }
      const cooldownRaw = catCooldownDays.trim();
      if (cooldownRaw !== "") {
        const n = Number(cooldownRaw);
        if (!Number.isFinite(n))
          throw new UserError("error.invalidNumber", { field: "revisit_cooldown_days" });
        config["revisit_cooldown_days"] = n;
      }
      const revisitPctRaw = catRevisitPct.trim();
      if (revisitPctRaw !== "") {
        const n = Number(revisitPctRaw);
        if (!Number.isFinite(n))
          throw new UserError("error.invalidNumber", { field: "revisit_points_pct" });
        config["revisit_points_pct"] = n;
      }
      const revisitCapRaw = catRevisitCap.trim();
      if (revisitCapRaw !== "") {
        const n = Number(revisitCapRaw);
        if (!Number.isFinite(n))
          throw new UserError("error.invalidNumber", { field: "max_paid_revisits_per_year" });
        config["max_paid_revisits_per_year"] = n;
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
      if (freshCfg["base_points"] != null)
        setCatBasePoints(String(freshCfg["base_points"]));
      if (freshCfg["revisit_cooldown_days"] != null)
        setCatCooldownDays(String(freshCfg["revisit_cooldown_days"]));
      if (freshCfg["revisit_points_pct"] != null)
        setCatRevisitPct(String(freshCfg["revisit_points_pct"]));
      if (freshCfg["max_paid_revisits_per_year"] != null)
        setCatRevisitCap(String(freshCfg["max_paid_revisits_per_year"]));
      setCatSuccess(t("admin.categoryUpdated", { slug }));
    } catch (e) {
      setCatResult(null);
      setCatError(userMessage(e, t));
    } finally {
      setCatSaving(false);
    }
  }, [catSlug, catRadius, catAccuracy, catBasePoints, catCooldownDays, catRevisitPct, catRevisitCap, t]);

  const handleCreateInvitation = useCallback(async () => {
    setInvError(null);
    setInvSuccess(null);
    setInvCopied(false);
    setInvCreating(true);
    try {
      const days = Number(invDays.trim() === "" ? "7" : invDays.trim());
      if (!Number.isFinite(days) || days < 1 || days > 90) {
        throw new UserError("error.invalidInvitationDays");
      }
      const created = await createInvitation({
        role: invRole,
        email: invEmail.trim() === "" ? null : invEmail.trim(),
        expires_in_days: Math.trunc(days),
        note: invNote.trim() === "" ? null : invNote.trim(),
      });
      setInvCreated(created);
      setInvSuccess(t("admin.invitationCreatedMsg", { id: created.id }));
      await loadInvitations();
    } catch (e) {
      setInvCreated(null);
      setInvError(userMessage(e, t));
    } finally {
      setInvCreating(false);
    }
  }, [invRole, invEmail, invDays, invNote, loadInvitations, t]);

  const handleCopyInvite = useCallback(async () => {
    if (!invCreated) return;
    try {
      if (navigator.clipboard) {
        await navigator.clipboard.writeText(invCreated.url);
        setInvCopied(true);
      } else {
        window.prompt(t("admin.invitationCopy"), invCreated.url);
      }
    } catch (e) {
      setInvError(userMessage(e, t, "error.clipboardFailed"));
    }
  }, [invCreated, t]);

  const handleRevokeInvitation = useCallback(
    async (id: number) => {
      setInvError(null);
      setInvSuccess(null);
      setInvBusyId(id);
      try {
        await revokeInvitation(id);
        setInvSuccess(t("admin.invitationRevoked", { id }));
        await loadInvitations();
      } catch (e) {
        setInvError(userMessage(e, t));
      } finally {
        setInvBusyId(null);
      }
    },
    [loadInvitations, t],
  );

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

  // Invitations load for admins only, and reload when the status filter
  // changes without touching the staging or ingest requests.
  useEffect(() => {
    if (me?.role !== "admin") return;
    void loadInvitations();
  }, [me, loadInvitations]);

  const handleReview = useCallback(
    async (id: number, action: "approve" | "reject") => {
      setError(null);
      setBusyId(id);
      try {
        const picked = stagingPositions[id];
        if (action === "approve" && picked) {
          await reviewStaging(id, "approve", picked);
        } else {
          await reviewStaging(id, action);
        }
        setStagingPositions((prev) => {
          if (!(id in prev)) return prev;
          const next = { ...prev };
          delete next[id];
          return next;
        });
        await loadStaging();
      } catch (e) {
        setError(userMessage(e, t));
      } finally {
        setBusyId(null);
      }
    },
    [loadStaging, stagingPositions, t],
  );

  const handleStagingMapPick = useCallback(
    (lat: number, lon: number) => {
      const id = selectedStagingId;
      if (id == null) return;
      setStagingPositions((prev) => ({ ...prev, [id]: { lat, lon } }));
    },
    [selectedStagingId],
  );

  const handleResetStagingPosition = useCallback(() => {
    const id = selectedStagingId;
    if (id == null) return;
    setStagingPositions((prev) => {
      if (!(id in prev)) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
  }, [selectedStagingId]);

  const loadMovePoi = useCallback(async () => {
    setMoveError(null);
    setMoveSuccess(null);
    setMoveLoading(true);
    try {
      const id = Number(movePoiId);
      if (!Number.isFinite(id)) {
        throw new UserError("error.invalidPoiId");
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
      setMoveError(userMessage(e, t));
    } finally {
      setMoveLoading(false);
    }
  }, [movePoiId, t]);

  useEffect(() => {
    if (!movePoiParam || !/^\d+$/.test(movePoiParam)) return;
    setMovePoiId(movePoiParam);
  }, [movePoiParam]);

  useEffect(() => {
    if (me?.role !== "admin") return;
    if (!movePoiParam || !/^\d+$/.test(movePoiParam)) return;
    if (movePoiId !== movePoiParam) return;
    if (initialMovePoiLoadedRef.current === movePoiParam) return;
    initialMovePoiLoadedRef.current = movePoiParam;
    void loadMovePoi();
  }, [me, movePoiParam, movePoiId, loadMovePoi]);

  useEffect(() => {
    if (me?.role !== "admin") return;
    if (typeof window === "undefined" || window.location.hash !== "#admin-pois") return;
    document.getElementById("admin-pois")?.scrollIntoView({ block: "start" });
  }, [me]);

  const handleMove = useCallback(async () => {
    setMoveError(null);
    setMoveSuccess(null);
    setMoveSaving(true);
    try {
      const id = Number(movePoiId);
      if (!Number.isFinite(id)) {
        throw new UserError("error.invalidPoiId");
      }
      const lat = Number(moveLat);
      const lon = Number(moveLon);
      await patchPoi(id, { lat, lon });
      const fresh = await fetchPoiById(id);
      setMovePoi(fresh);
      setMoveSuccess(t("detail.movedTo", { id, lat, lon }));
    } catch (e) {
      setMoveError(userMessage(e, t));
    } finally {
      setMoveSaving(false);
    }
  }, [movePoiId, moveLat, moveLon, t]);

  const loadStatusPoi = useCallback(async () => {
    setStatusError(null);
    setStatusSuccess(null);
    setStatusLoading(true);
    try {
      const id = Number(statusPoiId);
      if (!Number.isFinite(id)) {
        throw new UserError("error.invalidPoiId");
      }
      const poi = await fetchPoiById(id);
      setStatusPoi(poi);
    } catch (e) {
      setStatusPoi(null);
      setStatusError(userMessage(e, t));
    } finally {
      setStatusLoading(false);
    }
  }, [statusPoiId, t]);

  const handleStatusChange = useCallback(
    async (status: "published" | "hidden") => {
      setStatusError(null);
      setStatusSuccess(null);
      setStatusSaving(true);
      try {
        const id = Number(statusPoiId);
        if (!Number.isFinite(id)) {
          throw new UserError("error.invalidPoiId");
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
        setStatusError(userMessage(e, t));
      } finally {
        setStatusSaving(false);
      }
    },
    [statusPoiId, t],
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
      setIngestError(userMessage(e, t));
    } finally {
      setIngestRunning(false);
    }
  }, [ingestLimit, ingestSource, t]);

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
      setIngestError(userMessage(e, t));
    } finally {
      setIngestRunning(false);
    }
  }, [ingestLimit, ingestSource, loadIngestStatus, t]);

  const moveLatValue = Number(moveLat);
  const moveLonValue = Number(moveLon);
  const moveLatNum =
    moveLat.trim() !== "" && Number.isFinite(moveLatValue) ? moveLatValue : null;
  const moveLonNum =
    moveLon.trim() !== "" && Number.isFinite(moveLonValue) ? moveLonValue : null;
  const selectedStaging = items.find((item) => item.id === selectedStagingId) ?? null;
  const selectedPosition = selectedStaging
    ? (stagingPositions[selectedStaging.id] ?? {
        lat: selectedStaging.lat,
        lon: selectedStaging.lon,
      })
    : null;
  const selectedPositionMoved =
    selectedStaging != null &&
    selectedPosition != null &&
    (selectedPosition.lat !== selectedStaging.lat ||
      selectedPosition.lon !== selectedStaging.lon);

  if (meLoading) {
    return <div style={{ padding: 24 }}>{t("common.loading")}</div>;
  }

  if (unauthenticated || !me) {
    return (
      <div style={{ padding: 24 }}>
        <h1>{t("admin.title")}</h1>
        <p>
          {t("admin.loginToContinue")} <Link to="/profile">{t("nav.login")}</Link>
        </p>
      </div>
    );
  }

  if (me.role !== "admin") {
    return (
      <div style={{ padding: 24 }}>
        <h1>{t("admin.title")}</h1>
        <div data-testid="admin-denied">{t("admin.accessDenied")}</div>
        <p>
          <Link to="/">{t("nav.backToMap")}</Link>
        </p>
      </div>
    );
  }

  return (
    <div className="admin-shell" data-testid="admin-page">
      <header className="admin-topbar">
        <Link to="/" className="admin-brand" aria-label={t("nav.backToMap")}>
          <span
            className="admin-brand__mark"
            aria-hidden="true"
            dangerouslySetInnerHTML={{ __html: SOUTOK_LOGO_SVG }}
          />
          <span>su-tu</span>
        </Link>
        <div className="admin-topbar__titles">
          <h1 className="admin-topbar__title">{t("admin.title")}</h1>
          <span className="admin-topbar__subtitle">{t("admin.subtitle")}</span>
        </div>
        <div className="admin-topbar__actions">
          <Link to="/" className="btn btn--ghost btn--small">
            {t("nav.backToMap")}
          </Link>
        </div>
      </header>

      <main className="admin-main">
        <nav className="admin-toc" aria-label={t("admin.title")}>
          <a href="#admin-content">{t("admin.groupContent")}</a>
          <a href="#admin-pois">{t("admin.groupPois")}</a>
          <a href="#admin-ingestion">{t("admin.groupIngestion")}</a>
          <a href="#admin-taxonomy">{t("admin.groupTaxonomy")}</a>
          <a href="#admin-users">{t("admin.groupUsers")}</a>
        </nav>

        {error && (
          <div className="admin-alert admin-alert--error" data-testid="admin-error" role="alert">
            {error}
          </div>
        )}

        <section className="admin-group" id="admin-content">
          <h2 className="admin-group__title">{t("admin.groupContent")}</h2>
          <p className="admin-group__hint">{t("admin.groupContentHint")}</p>
          <div className="admin-card">
            <form className="admin-form admin-staging-filter" onSubmit={handleStagingFilterSubmit}>
              <label className="admin-field">
                <span className="admin-field__label">{t("admin.stagingNameFilter")}</span>
                <input
                  className="input"
                  data-testid="staging-name-filter"
                  value={stagingNameInput}
                  onChange={(event) => setStagingNameInput(event.target.value)}
                  placeholder={t("admin.stagingNamePlaceholder")}
                  type="search"
                />
              </label>
              <button
                type="submit"
                className="btn btn--primary btn--small admin-form__action"
                data-testid="staging-filter-apply"
                disabled={listLoading}
              >
                {t("admin.stagingFilterApply")}
              </button>
              {(stagingNameInput !== "" || stagingNameFilter !== "") && (
                <button
                  type="button"
                  className="btn btn--ghost btn--small admin-form__action"
                  data-testid="staging-filter-clear"
                  onClick={clearStagingNameFilter}
                >
                  {t("admin.stagingFilterClear")}
                </button>
              )}
            </form>
            {listLoading && items.length === 0 ? (
              <div>{t("admin.loadingStaging")}</div>
            ) : items.length === 0 ? (
              <div>
                <ul data-testid="staging-list" className="admin-staging-list" />
                <p className="admin-empty">
                  {stagingNameFilter !== ""
                    ? t("admin.stagingNoMatch")
                    : t("admin.noPending")}
                </p>
              </div>
            ) : (
              <div className="admin-review-layout">
                <ul data-testid="staging-list" className="admin-staging-list admin-review-list">
                  {items.map((item) => {
                    const selected = selectedStagingId === item.id;
                    return (
                      <li
                        key={item.id}
                        data-testid={`staging-row-${item.id}`}
                        className={`admin-staging-row ${selected ? "admin-staging-row--selected" : ""}`}
                      >
                        <button
                          type="button"
                          className="admin-staging-row__select"
                          data-testid={`staging-select-${item.id}`}
                          aria-pressed={selected}
                          onClick={() => setSelectedStagingId(item.id)}
                        >
                          <span className="admin-staging-row__name">{item.name}</span>
                          <span className="admin-staging-row__meta">
                            <span>{item.category_slug}</span>
                            <span className={`admin-badge admin-badge--${item.confidence}`}>
                              {item.confidence}
                            </span>
                            <span>
                              {item.lat.toFixed(5)}, {item.lon.toFixed(5)}
                            </span>
                          </span>
                        </button>
                        <div className="admin-staging-row__actions">
                          <button
                            type="button"
                            className="btn btn--primary btn--small"
                            data-testid={`approve-${item.id}`}
                            disabled={busyId === item.id}
                            onClick={() => void handleReview(item.id, "approve")}
                          >
                            {t("admin.approve")}
                          </button>
                          <button
                            type="button"
                            className="btn btn--ghost btn--small"
                            data-testid={`reject-${item.id}`}
                            disabled={busyId === item.id}
                            onClick={() => void handleReview(item.id, "reject")}
                          >
                            {t("admin.reject")}
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
                {selectedStaging ? (
                  <aside
                    className="admin-review-panel"
                    data-testid="staging-review-panel"
                    data-staging-id={selectedStaging.id}
                  >
                    <div className="admin-review-panel__head">
                      <h3>{t("admin.reviewTitle")}</h3>
                      <span className="admin-badge">#{selectedStaging.id}</span>
                    </div>
                    <strong className="admin-review-panel__name">{selectedStaging.name}</strong>
                    <AdminReviewMap
                      lat={selectedStaging.lat}
                      lon={selectedStaging.lon}
                      targetLat={selectedPosition?.lat ?? selectedStaging.lat}
                      targetLon={selectedPosition?.lon ?? selectedStaging.lon}
                      label={selectedStaging.name}
                      onPick={handleStagingMapPick}
                    />
                    <div className="admin-review-position-actions">
                      <span className="admin-review-position-note" data-testid="staging-review-original">
                        {selectedPositionMoved
                          ? `${t("admin.reviewOriginalPosition")}: ${selectedStaging.lat.toFixed(6)}, ${selectedStaging.lon.toFixed(6)}`
                          : ""}
                      </span>
                      <button
                        type="button"
                        className="btn btn--ghost btn--small"
                        data-testid="staging-review-reset"
                        disabled={!selectedPositionMoved || busyId === selectedStaging.id}
                        onClick={handleResetStagingPosition}
                      >
                        {t("admin.reviewResetPosition")}
                      </button>
                    </div>
                    <dl className="admin-review-meta">
                      <dt>{t("admin.reviewCategory")}</dt>
                      <dd>{selectedStaging.category_slug}</dd>
                      <dt>{t("admin.reviewConfidence")}</dt>
                      <dd>
                        <span
                          className={`admin-badge admin-badge--${selectedStaging.confidence}`}
                        >
                          {selectedStaging.confidence}
                        </span>
                      </dd>
                      <dt>{t("admin.reviewCoords")}</dt>
                      <dd data-testid="staging-review-coords">
                        {selectedPosition
                          ? `${selectedPosition.lat.toFixed(6)}, ${selectedPosition.lon.toFixed(6)}`
                          : `${selectedStaging.lat.toFixed(6)}, ${selectedStaging.lon.toFixed(6)}`}
                      </dd>
                      <dt>{t("admin.reviewSource")}</dt>
                      <dd>
                        {selectedStaging.source}
                        {selectedStaging.source_id ? ` - ${selectedStaging.source_id}` : ""}
                        {selectedStaging.source_version
                          ? ` (${selectedStaging.source_version})`
                          : ""}
                      </dd>
                      {selectedStaging.reason ? (
                        <>
                          <dt>{t("admin.reviewReason")}</dt>
                          <dd>{selectedStaging.reason}</dd>
                        </>
                      ) : null}
                      <dt>{t("admin.reviewMetadata")}</dt>
                      <dd>
                        <pre className="admin-code">
                          {JSON.stringify(selectedStaging.metadata ?? {}, null, 2)}
                        </pre>
                      </dd>
                    </dl>
                    <div className="admin-review-actions">
                      <button
                        type="button"
                        className="btn btn--primary btn--small"
                        data-testid="staging-review-approve"
                        disabled={busyId === selectedStaging.id}
                        onClick={() => void handleReview(selectedStaging.id, "approve")}
                      >
                        {t("admin.approve")}
                      </button>
                      <button
                        type="button"
                        className="btn btn--ghost btn--small"
                        data-testid="staging-review-reject"
                        disabled={busyId === selectedStaging.id}
                        onClick={() => void handleReview(selectedStaging.id, "reject")}
                      >
                        {t("admin.reject")}
                      </button>
                    </div>
                  </aside>
                ) : (
                  <p className="admin-empty" data-testid="staging-review-empty">
                    {t("admin.reviewSelectHint")}
                  </p>
                )}
              </div>
            )}
          </div>
        </section>

        <section className="admin-group" id="admin-pois">
          <h2 className="admin-group__title">{t("admin.groupPois")}</h2>
          <p className="admin-group__hint">{t("admin.groupPoisHint")}</p>
          <div className="admin-card">
      <section
        className="admin-subsection"
        data-testid="move-pin-section"
        data-testid-admin-move="admin-move-section"
      >
        <h2>{t("admin.movePin")}</h2>
        <p>{t("admin.moveDesc")}</p>
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <label>
            {t("admin.poiId")}{" "}
            <input
              data-testid="move-poi-id"
              value={movePoiId}
              onChange={(e) => setMovePoiId(e.target.value)}
              inputMode="numeric"
            />
          </label>
          <button
            type="button"
            data-testid="move-load"
            disabled={moveLoading}
            onClick={() => void loadMovePoi()}
          >
            {moveLoading ? t("common.loading") : t("admin.loadPoi")}
          </button>
        </div>
        {movePoi && (
          <div data-testid="move-current" style={{ marginTop: 8 }}>
            {t("admin.current", {
              value: `${movePoi.geometry.coordinates[1]}, ${movePoi.geometry.coordinates[0]} - ${movePoi.properties.name} (id ${movePoi.properties.id})`,
            })}
          </div>
        )}
        <AdminMovePinMap
          poi={movePoi}
          lat={moveLatNum}
          lon={moveLonNum}
          onPick={(nextLat, nextLon) => {
            setMoveLat(nextLat.toFixed(6));
            setMoveLon(nextLon.toFixed(6));
          }}
        />
        <div style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
          <label>
            {t("admin.newLat")}{" "}
            <input
              data-testid="move-lat"
              value={moveLat}
              onChange={(e) => setMoveLat(e.target.value)}
              inputMode="decimal"
              placeholder="50.11"
            />
          </label>
          <label>
            {t("admin.newLon")}{" "}
            <input
              data-testid="move-lon"
              value={moveLon}
              onChange={(e) => setMoveLon(e.target.value)}
              inputMode="decimal"
              placeholder="14.61"
            />
          </label>
          <button
            type="button"
            data-testid="move-submit"
            disabled={moveSaving}
            onClick={() => void handleMove()}
          >
            {moveSaving ? t("admin.moving") : t("admin.movePinBtn")}
          </button>
        </div>
        {moveSuccess && (
          <div data-testid="move-success" role="status" style={{ color: "green", marginTop: 8 }}>
            {moveSuccess}
          </div>
        )}
        {moveError && (
          <div
            data-testid="move-error"
            data-testid-admin-move-error="admin-move-error"
            role="alert"
            style={{ color: "red", marginTop: 8 }}
          >
            {moveError}
          </div>
        )}
      </section>
      <section
        className="admin-subsection"
        data-testid="status-section"
        data-testid-poi-status="poi-status-section"
        data-testid-admin-status="admin-status-section"
      >
        <h2>{t("admin.hideRestore")}</h2>
        <p>{t("admin.hideDesc")}</p>
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <label>
            {t("admin.poiId")}{" "}
            <input
              data-testid="status-poi-id"
              value={statusPoiId}
              onChange={(e) => setStatusPoiId(e.target.value)}
              inputMode="numeric"
            />
          </label>
          <button
            type="button"
            data-testid="status-load"
            disabled={statusLoading}
            onClick={() => void loadStatusPoi()}
          >
            {statusLoading ? t("common.loading") : t("admin.loadPoi")}
          </button>
        </div>
        {statusPoi && (
          <div data-testid="status-current" style={{ marginTop: 8 }}>
            {t("admin.current", {
              value: `${statusPoi.properties.status} - ${statusPoi.properties.name} (id ${statusPoi.properties.id})`,
            })}
          </div>
        )}
        <div style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
          <button
            type="button"
            data-testid="status-hide"
            disabled={statusSaving}
            onClick={() => void handleStatusChange("hidden")}
          >
            {statusSaving ? t("admin.saving") : t("admin.hide")}
          </button>
          <button
            type="button"
            data-testid="status-restore"
            disabled={statusSaving}
            onClick={() => void handleStatusChange("published")}
          >
            {statusSaving ? t("admin.saving") : t("admin.restore")}
          </button>
        </div>
        {statusSuccess && (
          <div data-testid="status-success" role="status" style={{ color: "green", marginTop: 8 }}>
            {statusSuccess}
          </div>
        )}
        {statusError && (
          <div
            data-testid="status-error"
            data-testid-admin-status-error="admin-status-error"
            role="alert"
            style={{ color: "red", marginTop: 8 }}
          >
            {statusError}
          </div>
        )}
      </section>
          </div>
        </section>

        <section className="admin-group" id="admin-ingestion">
          <h2 className="admin-group__title">{t("admin.groupIngestion")}</h2>
          <p className="admin-group__hint">{t("admin.groupIngestionHint")}</p>
          <div className="admin-card">
      <section
        className="admin-subsection"
        data-testid="ingest-section"
        data-testid-admin-ingest="admin-ingest-section"
        data-testid-ingest="ingest-section"
      >
        <h2>{t("admin.ingestTitle")}</h2>
        <p>{t("admin.ingestDesc")}</p>
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <button
            type="button"
            data-testid="ingest-status-refresh"
            disabled={ingestStatusLoading}
            onClick={() => void loadIngestStatus()}
          >
            {ingestStatusLoading ? t("common.loading") : t("admin.refreshCounts")}
          </button>
        </div>
        {ingestStatusLoading && !ingestStatus ? (
          <div>{t("admin.loadingCounts")}</div>
        ) : ingestStatus ? (
          <div data-testid="ingest-status" style={{ marginTop: 8 }}>
            Pending: {ingestStatus.pending}, Approved: {ingestStatus.approved}, Rejected:{" "}
            {ingestStatus.rejected}, Total: {ingestStatus.total} - high:{" "}
            {ingestStatus.by_confidence.high}, medium: {ingestStatus.by_confidence.medium}, low:{" "}
            {ingestStatus.by_confidence.low}
            {ingestStatus.last_run
              ? ` - last run ${ingestStatus.last_run.mode} inserted ${ingestStatus.last_run.inserted} at ${ingestStatus.last_run.at}`
              : " - no runs yet"}
          </div>
        ) : (
          <div data-testid="ingest-status" style={{ marginTop: 8 }}>
            {t("admin.noCounts")}
          </div>
        )}
        <div style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
          <label>
            {t("admin.limit")}{" "}
            <input
              data-testid="ingest-limit"
              value={ingestLimit}
              onChange={(e) => setIngestLimit(e.target.value)}
              inputMode="numeric"
              placeholder="20"
            />
          </label>
          <label>
            {t("admin.source")}{" "}
            <input
              data-testid="ingest-source"
              value={ingestSource}
              onChange={(e) => setIngestSource(e.target.value)}
              placeholder="all"
            />
          </label>
          <button
            type="button"
            data-testid="ingest-dry-run"
            data-testid-ingest-preview="ingest-preview"
            disabled={ingestRunning}
            onClick={() => void handleIngestDryRun()}
          >
            {ingestRunning ? t("admin.running") : t("admin.dryRun")}
          </button>
          <button
            type="button"
            data-testid="ingest-apply"
            data-testid-ingest-run="ingest-run"
            disabled={ingestRunning}
            onClick={() => void handleIngestApply()}
          >
            {ingestRunning ? t("admin.running") : t("admin.apply")}
          </button>
        </div>
        {ingestResult && (
          <div data-testid="ingest-result" style={{ marginTop: 8 }}>
            Mode: {ingestResult.mode}, kept: {ingestResult.stats.kept} (raw{" "}
            {ingestResult.stats.raw}, filtered {ingestResult.stats.filtered}, deduped{" "}
            {ingestResult.stats.deduped}), inserted: {ingestResult.inserted}, high:{" "}
            {ingestResult.confidence.high}, medium: {ingestResult.confidence.medium}, low:{" "}
            {ingestResult.confidence.low}
          </div>
        )}
        {ingestSuccess && (
          <div data-testid="ingest-success" role="status" style={{ color: "green", marginTop: 8 }}>
            {ingestSuccess}
          </div>
        )}
        {ingestError && (
          <div
            data-testid="ingest-error"
            data-testid-admin-ingest-error="admin-ingest-error"
            role="alert"
            style={{ color: "red", marginTop: 8 }}
          >
            {ingestError}
          </div>
        )}
      </section>
          </div>
        </section>

        <section className="admin-group" id="admin-taxonomy">
          <h2 className="admin-group__title">{t("admin.groupTaxonomy")}</h2>
          <p className="admin-group__hint">{t("admin.groupTaxonomyHint")}</p>
          <div className="admin-card">
      <section
        className="admin-subsection"
        data-testid="category-section"
        data-testid-category="category-section"
        data-testid-admin-category="admin-category-section"
        data-testid-config="config-section"
        data-testid-category-config="category-config-section"
      >
        <h2>{t("admin.categoryTitle")}</h2>
        <p>{t("admin.categoryDesc")}</p>
        <p>{t("admin.gamificationDesc")}</p>
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <label>
            {t("admin.categorySlug")}{" "}
            <input
              data-testid="category-slug"
              data-testid-category-slug="category-slug"
              value={catSlug}
              onChange={(e) => setCatSlug(e.target.value)}
              placeholder="pramen"
            />
          </label>
          <button
            type="button"
            data-testid="category-load"
            disabled={catLoading}
            onClick={() => void loadCategory()}
          >
            {catLoading ? t("common.loading") : t("admin.loadConfig")}
          </button>
        </div>
        {category && (
          <div
            data-testid="category-current"
            data-testid-category-current="category-current"
            style={{ marginTop: 8 }}
          >
            {t("admin.current", {
              value: `${category.slug} - default_radius_m ${String((category.config as Record<string, unknown>)?.["default_radius_m"] ?? "")}, max_accuracy_m ${String((category.config as Record<string, unknown>)?.["max_accuracy_m"] ?? "")}`,
            })}
          </div>
        )}
        {category && (
          <div data-testid="category-config" style={{ marginTop: 8 }}>
            {JSON.stringify(category.config)}
          </div>
        )}
        <div style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
          <label>
            {t("admin.defaultRadius")}{" "}
            <input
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
          <label>
            {t("admin.maxAccuracy")}{" "}
            <input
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
          <label>
            {t("admin.basePoints")}{" "}
            <input
              data-testid="category-base-points"
              value={catBasePoints}
              onChange={(e) => setCatBasePoints(e.target.value)}
              inputMode="numeric"
              placeholder="100"
            />
          </label>
          <label>
            {t("admin.cooldownDays")}{" "}
            <input
              data-testid="category-cooldown-days"
              value={catCooldownDays}
              onChange={(e) => setCatCooldownDays(e.target.value)}
              inputMode="numeric"
              placeholder="30"
            />
          </label>
          <label>
            {t("admin.revisitPct")}{" "}
            <input
              data-testid="category-revisit-pct"
              value={catRevisitPct}
              onChange={(e) => setCatRevisitPct(e.target.value)}
              inputMode="numeric"
              placeholder="25"
            />
          </label>
          <label>
            {t("admin.revisitCap")}{" "}
            <input
              data-testid="category-revisit-cap"
              value={catRevisitCap}
              onChange={(e) => setCatRevisitCap(e.target.value)}
              inputMode="numeric"
              placeholder="4"
            />
          </label>
          <button
            type="button"
            data-testid="category-save"
            data-testid-category-save="category-save"
            data-testid-category-submit="category-submit"
            data-testid-category-patch="category-patch"
            disabled={catSaving}
            onClick={() => void handleCategorySave()}
          >
            {catSaving ? t("admin.saving") : t("admin.saveConfig")}
          </button>
        </div>
        {catResult && (
          <div
            data-testid="category-result"
            data-testid-category-result="category-result"
            data-testid-config-result="config-result"
            style={{ marginTop: 8 }}
          >
            Result: {catResult.slug} - {JSON.stringify(catResult.config)}
          </div>
        )}
        {catSuccess && (
          <div
            data-testid="category-success"
            data-testid-category-success="category-success"
            data-testid-config-success="config-success"
            role="status"
            style={{ color: "green", marginTop: 8 }}
          >
            {catSuccess}
          </div>
        )}
        {catError && (
          <div
            data-testid="category-error"
            data-testid-category-error="category-error"
            data-testid-config-error="config-error"
            data-testid-admin-category-error="admin-category-error"
            role="alert"
            style={{ color: "red", marginTop: 8 }}
          >
            {catError}
          </div>
        )}
      </section>
          </div>
        </section>

        <section className="admin-group" id="admin-users">
          <h2 className="admin-group__title">{t("admin.groupUsers")}</h2>
          <p className="admin-group__hint">{t("admin.groupUsersHint")}</p>
          <div className="admin-card">
      <AdminUsersPanel currentUserId={me.id} />
      <section
        className="admin-subsection"
        data-testid="invitations-section"
        data-testid-admin-invitations="admin-invitations"
      >
        <h2>{t("admin.invitationsTitle")}</h2>
        <p>{t("admin.invitationsDesc")}</p>
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <label>
            {t("admin.invitationRole")}{" "}
            <select
              data-testid="invitation-role"
              value={invRole}
              onChange={(e) => setInvRole(e.target.value === "admin" ? "admin" : "user")}
            >
              <option value="user">{t("admin.invitationRoleUser")}</option>
              <option value="admin">{t("admin.invitationRoleAdmin")}</option>
            </select>
          </label>
          <label>
            {t("admin.invitationEmail")}{" "}
            <input
              data-testid="invitation-email"
              value={invEmail}
              onChange={(e) => setInvEmail(e.target.value)}
              placeholder="friend@example.com"
            />
          </label>
          <label>
            {t("admin.invitationExpiry")}{" "}
            <input
              data-testid="invitation-expiry"
              value={invDays}
              onChange={(e) => setInvDays(e.target.value)}
              inputMode="numeric"
              placeholder="7"
            />
          </label>
          <label>
            {t("admin.invitationNote")}{" "}
            <input
              data-testid="invitation-note"
              value={invNote}
              onChange={(e) => setInvNote(e.target.value)}
              placeholder="for a friend"
            />
          </label>
          <button
            type="button"
            data-testid="invitation-create"
            disabled={invCreating}
            onClick={() => void handleCreateInvitation()}
          >
            {invCreating ? t("admin.invitationCreating") : t("admin.invitationCreate")}
          </button>
        </div>
        {invCreated && (
          <div data-testid="invitation-created" style={{ marginTop: 8 }}>
            <div>{t("admin.invitationUrl")}</div>
            <code data-testid="invitation-url">{invCreated.url}</code>
            <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
              <button type="button" data-testid="invitation-copy" onClick={() => void handleCopyInvite()}>
                {invCopied ? t("admin.invitationCopied") : t("admin.invitationCopy")}
              </button>
              <span className="hint--muted">{t("admin.invitationUrlOnce")}</span>
            </div>
          </div>
        )}
        {invSuccess && (
          <div data-testid="invitation-success" role="status" style={{ color: "green", marginTop: 8 }}>
            {invSuccess}
          </div>
        )}
        {invError && (
          <div data-testid="invitation-error" role="alert" style={{ color: "red", marginTop: 8 }}>
            {invError}
          </div>
        )}
        <div style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 12 }}>
          <h3 style={{ margin: 0 }}>{t("admin.invitationListHeading")}</h3>
          <label>
            {t("admin.invitationFilter")}{" "}
            <select
              data-testid="invitation-filter"
              value={invFilter}
              onChange={(e) => setInvFilter(e.target.value as InvitationStatusFilter)}
            >
              <option value="all">{t("filter.all")}</option>
              <option value="pending">{t("admin.invitationStatusPending")}</option>
              <option value="used">{t("admin.invitationStatusUsed")}</option>
              <option value="revoked">{t("admin.invitationStatusRevoked")}</option>
              <option value="expired">{t("admin.invitationStatusExpired")}</option>
            </select>
          </label>
          <button type="button" data-testid="invitation-refresh" disabled={invListLoading} onClick={() => void loadInvitations()}>
            {invListLoading ? t("common.loading") : t("admin.invitationRefresh")}
          </button>
        </div>
        {invListLoading && invitations.length === 0 ? (
          <div>{t("common.loading")}</div>
        ) : invitations.length === 0 ? (
          <ul data-testid="invitation-list" />
        ) : (
          <table data-testid="invitation-list" style={{ marginTop: 8, borderCollapse: "collapse" }}>
            <thead>
              <tr>
                <th>{t("admin.invitationStatus")}</th>
                <th>{t("admin.invitationRole")}</th>
                <th>{t("admin.invitationEmail")}</th>
                <th>{t("admin.invitationCreated")}</th>
                <th>{t("admin.invitationExpires")}</th>
                <th>{t("admin.invitationUsedBy")}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {invitations.map((inv) => (
                <tr key={inv.id} data-testid={`invitation-row-${inv.id}`}>
                  <td>{invitationStatusLabel(t, inv.status)}</td>
                  <td>{inv.role}</td>
                  <td>{inv.email ?? "-"}</td>
                  <td>{new Date(inv.created_at).toLocaleString()}</td>
                  <td>{new Date(inv.expires_at).toLocaleString()}</td>
                  <td>{inv.used_by ?? "-"}</td>
                  <td>
                    {inv.status === "pending" && (
                      <button
                        type="button"
                        data-testid={`invitation-revoke-${inv.id}`}
                        disabled={invBusyId === inv.id}
                        onClick={() => void handleRevokeInvitation(inv.id)}
                      >
                        {invBusyId === inv.id ? t("common.loading") : t("admin.invitationRevoke")}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {invitations.length === 0 && !invListLoading && (
          <div className="hint--muted">{t("admin.invitationEmpty")}</div>
        )}
      </section>
          </div>
        </section>
      </main>
    </div>
  );
}
