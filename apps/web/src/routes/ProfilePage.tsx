import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  fetchMe,
  fetchStats,
  fetchMyVisits,
  fetchExport,
  deleteMe,
  deleteVisit,
  patchMe,
  login,
  register,
  logoutLocal,
  isAuthenticated,
} from "../lib/api";
import { useStats } from "../hooks/useStats";
import { usePois } from "../hooks/usePois";
import { useVisits } from "../hooks/useVisits";
import { buildVisitHistory } from "../lib/clustering";
import { LanguageToggle, useI18n } from "../i18n/LanguageContext";
import { Icon } from "../components/Icon";
import "../styles/profile.css";

function initialOf(name: string | null | undefined): string {
  const trimmed = (name ?? "").trim();
  return trimmed ? trimmed.charAt(0).toUpperCase() : "?";
}

function ProfileTopbar() {
  const { t } = useI18n();
  return (
    <header className="profile-topbar">
      <Link
        to="/"
        className="icon-button profile-back"
        data-testid="profile-back"
        aria-label={t("nav.backToMap")}
        title={t("nav.backToMap")}
      >
        <Icon name="arrow-left" />
      </Link>
      <h1 className="profile-topbar__title">{t("profile.title")}</h1>
      <LanguageToggle />
    </header>
  );
}

function LoginForm({ onSuccess }: { onSuccess: () => void }) {
  const { t } = useI18n();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handle = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    setLoading(true);
    try {
      await login(email, password);
      onSuccess();
      // reload to trigger queries re-evaluation (isAuthenticated uses localStorage)
      window.location.reload();
    } catch (e2) {
      setErr((e2 as Error).message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <form onSubmit={handle} className="profile-login">
      <h3>{t("auth.loginTitle")}</h3>
      <div className="profile-form__hint" data-testid="login-hint">
        {t("auth.loginHint")}
      </div>
      <input
        type="email"
        placeholder={t("auth.email")}
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        required
        autoComplete="email"
        className="input profile-input"
        data-testid="login-email"
      />
      <input
        type="password"
        placeholder={t("auth.password")}
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        required
        autoComplete="current-password"
        className="input profile-input"
        data-testid="login-password"
      />
      <button type="submit" className="btn btn--primary" disabled={loading} data-testid="login-submit">
        {loading ? "..." : t("auth.login")}
      </button>
      {err && <div className="profile-error">{err}</div>}
    </form>
  );
}

function RegisterForm({ onSuccess }: { onSuccess: () => void }) {
  const { t } = useI18n();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handle = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    setLoading(true);
    try {
      // Posts email plus password plus display name to /auth/register (201),
      // then auto-logins with the same credentials inside register().
      await register(email, password, displayName);
      onSuccess();
      // reload to trigger queries re-evaluation (isAuthenticated uses localStorage)
      window.location.reload();
    } catch (e2) {
      // Inline form error without navigation - duplicate-email (409) and
      // validation failures (422) stay on the form.
      setErr((e2 as Error).message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <form onSubmit={handle} className="profile-register" data-testid="register-form">
      <h3>{t("auth.registerTitle")}</h3>
      <div className="profile-form__hint" data-testid="register-hint">
        {t("auth.registerHint")}
      </div>
      <input
        type="email"
        placeholder={t("auth.email")}
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        required
        autoComplete="email"
        className="input profile-input"
        data-testid="register-email"
        name="email"
      />
      <input
        type="password"
        placeholder={t("auth.password")}
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        required
        minLength={8}
        autoComplete="new-password"
        className="input profile-input"
        data-testid="register-password"
        name="password"
      />
      <input
        type="text"
        placeholder={t("auth.displayName")}
        aria-label="display-name"
        value={displayName}
        onChange={(e) => setDisplayName(e.target.value)}
        required
        autoComplete="nickname"
        className="input profile-input"
        data-testid="register-displayname"
        name="display_name"
      />
      <button
        type="submit"
        className="btn btn--secondary"
        disabled={loading}
        data-testid="register-submit"
      >
        {loading ? "..." : t("auth.register")}
      </button>
      {err && (
        <div className="profile-error" data-testid="register-error">
          {err}
        </div>
      )}
    </form>
  );
}

export function ProfilePage() {
  const { t } = useI18n();
  const authed = isAuthenticated();
  // Tolerate logged-out state: history section gates on visitsUnauthorized
  // and shows a login hint instead of an empty list.
  const visitsUnauthorized = !authed;
  const qc = useQueryClient();
  const [editName, setEditName] = useState("");
  const [editOpen, setEditOpen] = useState(false);
  const [editMsg, setEditMsg] = useState<string | null>(null);
  const [undoErrors, setUndoErrors] = useState<Record<number, string>>({});
  const [undoPendingId, setUndoPendingId] = useState<number | null>(null);

  const meQ = useQuery({
    queryKey: ["me"],
    queryFn: fetchMe,
    enabled: authed,
    retry: false,
  });

  const statsQ = useStats();

  // Already fetched visits via useVisits (wraps fetchMyVisits) - single
  // GET /visits/me, reused for history with no extra request per visit.
  const visitsQ = useVisits();
  // Keep fetchMyVisits reference so the history join stays tied to the
  // already fetched visits query (see useVisits).
  void fetchMyVisits;
  void fetchStats;

  // Already loaded POI set via usePois - single paged full load through
  // GET /pois, reused for history name resolution in memory.
  const poisQ = usePois({ status: "published", limit: 100 });

  const visits = visitsQ.data ?? [];
  const pois = poisQ.data?.features ?? [];

  const visitHistory = useMemo(() => {
    // In-memory only - joins already fetched visits with the already loaded
    // POI set, no extra network request to render history. Names resolve
    // from the in-memory POI set first with a POI id fallback, ordered
    // newest-first by visited_at.
    return buildVisitHistory(visits, pois);
  }, [visits, pois]);

  const patchMut = useMutation({
    mutationFn: (name: string) => patchMe(name),
    onSuccess: (data) => {
      qc.invalidateQueries({ queryKey: ["me"] });
      setEditMsg(t("auth.savedAs", { name: data.display_name }));
      setEditOpen(false);
      setTimeout(() => setEditMsg(null), 2000);
    },
    onError: (e) => setEditMsg((e as Error).message),
  });

  const handleShareMap = async () => {
    // share map state - current filters from URL are already shareable, but profile share is generic
    const mapUrl = `${window.location.origin}/`;
    try {
      if (navigator.share) {
        await navigator.share({ title: "su-tu map", url: mapUrl });
      } else if (navigator.clipboard) {
        await navigator.clipboard.writeText(mapUrl);
        alert(t("filter.mapLinkCopied"));
      } else {
        window.prompt(t("common.copyLink"), mapUrl);
      }
    } catch {
      // ignore
    }
  };

  const handleShareStats = async () => {
    if (!statsQ.data) return;
    const pct = statsQ.data.completion_pct;
    const txt = `su-tu: ${statsQ.data.collected}/${statsQ.data.total_pois} (${pct}%) collected - ${window.location.origin}/profile`;
    try {
      if (navigator.share) {
        await navigator.share({ title: "su-tu stats", text: txt, url: window.location.href });
      } else if (navigator.clipboard) {
        await navigator.clipboard.writeText(txt);
        alert(t("profile.statsCopied"));
      } else {
        window.prompt(t("common.copyLink"), txt);
      }
    } catch {
      // ignore
    }
  };

  const handleExport = async () => {
    try {
      const data = await fetchExport();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "su-tu-export.json";
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      alert((e as Error).message);
    }
  };

  const handleDelete = async () => {
    if (!confirm(t("profile.deleteConfirmPrompt"))) return;
    try {
      await deleteMe();
      logoutLocal();
      alert(t("profile.accountDeleted"));
      window.location.href = "/";
    } catch (e) {
      alert((e as Error).message);
    }
  };

  const handleLogout = () => {
    logoutLocal();
    window.location.reload();
  };

  const handleUndo = async (visitId: number) => {
    if (!confirm(t("profile.undoConfirmLong"))) return;
    setUndoErrors((prev) => {
      if (!(visitId in prev)) return prev;
      const next = { ...prev };
      delete next[visitId];
      return next;
    });
    setUndoPendingId(visitId);
    try {
      await deleteVisit(visitId);
      await qc.invalidateQueries({ queryKey: ["visits", "me"] });
      await qc.invalidateQueries({ queryKey: ["me", "stats"] });
    } catch (e) {
      setUndoErrors((prev) => ({ ...prev, [visitId]: (e as Error).message }));
    } finally {
      setUndoPendingId((cur) => (cur === visitId ? null : cur));
    }
  };

  if (!authed) {
    return (
      <div className="profile-page" data-testid="profile-page">
        <div className="profile-screen" data-testid="profile-screen">
          <ProfileTopbar />
          <section className="profile-card profile-guest">
            <p className="profile-guest__note">{t("auth.notLoggedIn")}</p>
            <div className="profile-auth">
              <div className="profile-auth__pane">
                <LoginForm onSuccess={() => qc.invalidateQueries()} />
              </div>
              <div className="profile-auth__pane">
                <RegisterForm onSuccess={() => qc.invalidateQueries()} />
              </div>
            </div>
          </section>
          <section className="profile-card" data-testid="history-card">
            <div className="profile-section" data-testid="history-section">
              <h2 className="profile-card__title">{t("profile.history")}</h2>
              <p className="hint--muted profile-section__hint">{t("profile.historyHint")}</p>
              <div className="profile-empty" data-testid="history-login-hint">
                {t("profile.loginForHistory")}
              </div>
            </div>
          </section>
          <footer className="profile-footer">
            <span>su-tu - {t("app.tagline")}</span>
          </footer>
        </div>
      </div>
    );
  }

  const stats = statsQ.data;
  const me = meQ.data;
  const avatarInitial = initialOf(me?.display_name);

  return (
    <div className="profile-page" data-testid="profile-page">
      <div className="profile-screen" data-testid="profile-screen">
        <ProfileTopbar />

        {meQ.isLoading && <div className="profile-loading">{t("profile.loading")}</div>}
        {meQ.error && (
          <div className="profile-error">
            {t("profile.loadFailed", { message: (meQ.error as Error).message })}
          </div>
        )}
        {me && (
          <section className="profile-card profile-identity" data-testid="profile-card">
            <div className="profile-avatar" data-testid="profile-avatar" aria-hidden="true">
              <span className="profile-avatar__initial">{avatarInitial}</span>
              <span className="profile-avatar__badge">
                <Icon name="camera" size={14} />
              </span>
            </div>
            <div className="profile-identity__body">
              <div className="profile-identity__row">
                <h2 className="profile-identity__name">{me.display_name}</h2>
                <button
                  type="button"
                  className="icon-button profile-edit-icon"
                  data-testid="profile-edit-icon"
                  aria-label={t("profile.editName")}
                  title={t("profile.editName")}
                  aria-expanded={editOpen}
                  onClick={() => {
                    setEditOpen((open) => !open);
                    setEditName(me.display_name);
                  }}
                >
                  <Icon name="edit" size={18} />
                </button>
              </div>
              <div className="profile-identity__email">{me.email}</div>
              <div className="profile-identity__meta">
                {me.created_at ? new Date(me.created_at).toLocaleDateString() : ""}
              </div>
              {editOpen && (
                <div className="profile-edit">
                  <label className="profile-edit__label" htmlFor="profile-display-name">
                    {t("auth.newDisplayName")}
                  </label>
                  <input
                    id="profile-display-name"
                    className="input profile-input"
                    placeholder={t("auth.newDisplayName")}
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    data-testid="edit-displayname"
                  />
                  <div className="profile-edit__actions">
                    <button
                      type="button"
                      className="btn btn--primary btn--small"
                      onClick={() => {
                        const v = editName.trim();
                        if (!v) return;
                        patchMut.mutate(v);
                      }}
                      disabled={patchMut.isPending || !editName.trim()}
                      data-testid="edit-save"
                    >
                      {patchMut.isPending ? "..." : t("auth.saveName")}
                    </button>
                    <button
                      type="button"
                      className="btn btn--ghost btn--small"
                      onClick={() => setEditOpen(false)}
                    >
                      {t("profile.cancel")}
                    </button>
                  </div>
                </div>
              )}
              {editMsg && (
                <div className="hint--success" role="status">
                  {editMsg}
                </div>
              )}
            </div>
          </section>
        )}

        <section className="profile-card profile-stats" data-testid="stats-card">
          <h2 className="profile-card__title">{t("profile.stats")}</h2>
          {statsQ.isLoading && <div className="profile-loading">{t("profile.loadingStats")}</div>}
          {statsQ.error && (
            <div className="profile-error">
              {t("profile.statsFailed", { message: (statsQ.error as Error).message })}
            </div>
          )}
          {stats && (
            <>
              <div className="profile-summary">
                <div className="profile-summary__figure">
                  <div className="profile-summary__value" data-testid="stats-total">
                    {stats.collected} / {stats.total_pois}
                  </div>
                  <div className="profile-summary__label">{t("profile.collected")}</div>
                </div>
                <div className="profile-summary__figure">
                  <div className="profile-summary__value" data-testid="stats-completion">
                    {stats.completion_pct}%
                  </div>
                  <div className="profile-summary__label">{t("profile.completionLabel")}</div>
                </div>
              </div>
              <div
                className="progress-bar"
                role="progressbar"
                aria-label={t("profile.completionLabel")}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={stats.completion_pct}
              >
                <div className="progress-bar__fill" style={{ width: `${stats.completion_pct}%` }} />
              </div>
              <div className="stats-actions">
                <button type="button" className="btn btn--ghost btn--small" onClick={handleShareMap} data-testid="share-map">
                  <Icon name="share" size={18} />
                  {t("filter.shareMap")}
                </button>
                <button type="button" className="btn btn--ghost btn--small" onClick={handleShareStats} data-testid="share-stats">
                  <Icon name="copy" size={18} />
                  {t("profile.shareStats")}
                </button>
              </div>
              <div className="hint--muted" data-testid="stats-local">
                {t("profile.onThisMap", {
                  loaded: pois.length,
                  collected: visitHistory.length,
                })}
              </div>

              <div className="stats-by-category">
                {stats.by_category.map((c) => (
                  <div key={c.slug} className="stats-cat" data-testid={`stat-${c.slug}`}>
                    <div className="stats-cat__header">
                      <span className="stats-cat__dot" style={{ background: c.color }} />
                      <strong className="stats-cat__name">{c.name}</strong>
                      <span className="stats-cat__count">
                        {c.collected} / {c.total}
                      </span>
                      <span className="stats-cat__pct">{c.completion_pct}%</span>
                    </div>
                    <div className="progress-bar progress-bar--small">
                      <div
                        className="progress-bar__fill"
                        style={{ width: `${c.completion_pct}%`, background: c.color }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </section>

        <section className="profile-card profile-history" data-testid="history-card">
          <div className="profile-section" data-testid="history-section">
            <div className="profile-section__head">
              <h2 className="profile-card__title">{t("profile.history")}</h2>
              {!visitsUnauthorized && (
                <span className="profile-badge" data-testid="history-count">
                  {t("profile.historyCount", { count: visitHistory.length })}
                </span>
              )}
            </div>
            <p className="hint--muted profile-section__hint">{t("profile.historyHint")}</p>
            {visitsUnauthorized ? (
              <div className="profile-empty" data-testid="history-login-hint">
                {t("profile.loginForHistory")}
              </div>
            ) : (
              <>
                {visitsQ.isLoading && <div className="profile-loading">{t("map.loading")}</div>}
                {visitsQ.error && (
                  <div className="profile-error">
                    {t("profile.statsFailed", { message: (visitsQ.error as Error).message })}
                  </div>
                )}
                {!visitsQ.isLoading && !visitsQ.error && visitHistory.length === 0 && (
                  <div className="profile-empty" data-testid="history-empty">
                    {t("profile.historyEmpty")}
                  </div>
                )}
                {visitHistory.length > 0 && (
                  <ul className="history-list" data-testid="history-list">
                    {visitHistory.map((entry) => (
                      <li
                        key={`${entry.poiId}-${entry.visit.id}`}
                        className="history-item"
                        data-testid={`history-row-${entry.poiId}`}
                      >
                        <div className="history-item__main">
                          <Link to={`/?poi=${entry.poiId}`} className="history-item__poi">
                            {entry.name}
                          </Link>
                          {entry.distanceM != null && (
                            <span className="hint--muted">
                              {t("map.mAway", { count: Math.round(entry.distanceM) })}
                            </span>
                          )}
                        </div>
                        <div className="history-item__meta">
                          <span className="history-item__date">
                            {entry.visitedAt
                              ? t("profile.visited", {
                                  date: new Date(entry.visitedAt).toLocaleString(),
                                })
                              : t("profile.visitedUnknown")}
                          </span>
                          <Link
                            to={`/?poi=${entry.poiId}`}
                            className="history-item__map"
                            aria-label={t("profile.mapBtn")}
                          >
                            <Icon name="map" size={16} />
                            <span>{t("profile.mapBtn")}</span>
                          </Link>
                          <button
                            type="button"
                            className="btn btn--ghost btn--small"
                            data-testid={`undo-${entry.visit.id}`}
                            onClick={() => handleUndo(entry.visit.id)}
                            disabled={undoPendingId === entry.visit.id}
                          >
                            {undoPendingId === entry.visit.id ? "..." : t("profile.undo")}
                          </button>
                        </div>
                        {undoErrors[entry.visit.id] && (
                          <div
                            className="profile-error"
                            data-testid={`undo-error-${entry.visit.id}`}
                          >
                            {undoErrors[entry.visit.id]}
                          </div>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </div>
        </section>

        <section className="profile-card profile-account" data-testid="account-card">
          <h2 className="profile-card__title">{t("profile.account")}</h2>
          <div className="profile-account__actions">
            <button type="button" className="btn btn--secondary" onClick={handleExport} data-testid="export-btn">
              <Icon name="export" size={18} />
              {t("profile.exportJson")}
            </button>
            <button type="button" className="btn btn--ghost" onClick={handleLogout} data-testid="logout-button">
              <Icon name="logout" size={18} />
              {t("nav.logout")}
            </button>
          </div>
          <div className="profile-account__danger">
            <h3 className="profile-danger__title">{t("profile.dangerZone")}</h3>
            <p className="hint--muted">{t("profile.hardDeleteNote")}</p>
            <button type="button" className="btn btn--danger" onClick={handleDelete} data-testid="delete-account">
              <Icon name="trash" size={18} />
              {t("profile.deleteAccountGdpr")}
            </button>
          </div>
        </section>

        <footer className="profile-footer">
          <span>{t("profile.shareUrlNote")}</span>
          <Link to="/about">{t("nav.about")}</Link>
        </footer>
      </div>
    </div>
  );
}
