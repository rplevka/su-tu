import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  fetchMe,
  fetchStats,
  fetchMyVisits,
  fetchMyLeaderboard,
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
import { useAuthConfig } from "../hooks/useAuthConfig";
import { registrationGate } from "../lib/registrationMode";
import { usePois } from "../hooks/usePois";
import { useVisits } from "../hooks/useVisits";
import { buildVisitHistory } from "../lib/clustering";
import { LanguageToggle, useI18n } from "../i18n/LanguageContext";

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
      <div data-testid="login-hint">{t("auth.loginHint")}</div>
      <input
        type="email"
        placeholder={t("auth.email")}
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        required
        className="profile-input"
        data-testid="login-email"
      />
      <input
        type="password"
        placeholder={t("auth.password")}
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        required
        className="profile-input"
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
      <div data-testid="register-hint">{t("auth.registerHint")}</div>
      <input
        type="email"
        placeholder={t("auth.email")}
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        required
        className="profile-input"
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
        className="profile-input"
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
        className="profile-input"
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
  const authConfigQ = useAuthConfig();
  // Invite-only mode replaces the inline register form with a link to the
  // /register page, which needs the token from the invitation email. While
  // the mode is unknown no form renders, so invite mode never flashes one.
  const registrationState = registrationGate(authConfigQ);
  const [editName, setEditName] = useState("");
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

  // Leaderboard row powers the points card: total points, rank, places, and
  // first finds, all from one GET /leaderboard/me request.
  const pointsQ = useQuery({
    queryKey: ["leaderboard", "me", "all", null],
    queryFn: () => fetchMyLeaderboard({ period: "all" }),
    enabled: authed,
    staleTime: 30 * 1000,
    retry: false,
  });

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
        <div data-testid="profile-screen">
          <header className="profile-header">
            <h1>{t("profile.title")}</h1>
            <Link to="/" className="btn btn--ghost btn--small">
              {t("nav.backToMap")}
            </Link>
            <LanguageToggle />
          </header>
          <div className="profile-card">
            <p>{t("auth.notLoggedIn")}</p>
            <LoginForm onSuccess={() => qc.invalidateQueries()} />
            {registrationState === "loading" && (
              <div data-testid="register-mode-loading">{t("common.loading")}</div>
            )}
            {registrationState === "error" && (
              <div data-testid="register-mode-error" role="alert" className="profile-error">
                <p>{t("register.configFailed")}</p>
                <button
                  type="button"
                  className="btn btn--ghost btn--small"
                  onClick={() => void authConfigQ.refetch()}
                >
                  {t("common.retry")}
                </button>
              </div>
            )}
            {registrationState === "invite" && (
              <div data-testid="invite-register-link">
                <h3>{t("auth.registerTitle")}</h3>
                <p>{t("auth.inviteOnly")}</p>
                <Link to="/register" className="btn btn--secondary" data-testid="invite-register-btn">
                  {t("auth.inviteRegisterLink")}
                </Link>
              </div>
            )}
            {registrationState === "open" && (
              <RegisterForm onSuccess={() => qc.invalidateQueries()} />
            )}
          </div>
          <div className="profile-card" data-testid="history-card">
            <div data-testid="history-section">
              <h2>{t("profile.history")}</h2>
              <div className="hint--muted">{t("profile.historyHint")}</div>
              <div data-testid="history-login-hint">{t("profile.loginForHistory")}</div>
            </div>
          </div>
          <footer className="profile-footer">
            <span>su-tu - {t("app.tagline")}</span>
          </footer>
        </div>
      </div>
    );
  }

  const stats = statsQ.data;
  const me = meQ.data;

  return (
    <div className="profile-page" data-testid="profile-page">
      <div data-testid="profile-screen">
        <header className="profile-header">
          <h1>{t("profile.title")}</h1>
          <div className="profile-header__actions">
            <Link to="/" className="btn btn--ghost btn--small">
              {t("nav.backToMap")}
            </Link>
            <button
              className="btn btn--ghost btn--small"
              data-testid="logout-button"
              onClick={() => {
                logoutLocal();
                window.location.reload();
              }}
            >
              {t("nav.logout")}
            </button>
            <LanguageToggle />
          </div>
        </header>

        {meQ.isLoading && <div className="profile-loading">{t("profile.loading")}</div>}
        {meQ.error && (
          <div className="profile-error">
            {t("profile.loadFailed", { message: (meQ.error as Error).message })}
          </div>
        )}
        {me && (
          <div className="profile-card" data-testid="profile-card">
            <h2>{me.display_name}</h2>
            <div className="profile-meta">
              <span>{me.email}</span>
              <span className="hint--muted">created {me.created_at ? new Date(me.created_at).toLocaleDateString() : ""}</span>
            </div>
            <div className="profile-edit">
              <input
                className="profile-input"
                placeholder={t("auth.newDisplayName")}
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                data-testid="edit-displayname"
              />
              <button
                className="btn btn--secondary btn--small"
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
              {editMsg && <span className="hint--success">{editMsg}</span>}
            </div>
          </div>
        )}

        <div className="profile-card" data-testid="profile-points-card">
          <h2>{t("profile.points")}</h2>
          <div className="hint--muted">{t("profile.pointsHint")}</div>
          {pointsQ.isLoading && <div>{t("common.loading")}</div>}
          {pointsQ.error && (
            <div className="profile-error">
              {t("profile.pointsFailed", { message: (pointsQ.error as Error).message })}
            </div>
          )}
          {pointsQ.data && (
            <div className="points-grid">
              <div className="points-stat">
                <div className="points-stat__value" data-testid="profile-points">
                  {pointsQ.data.points}
                </div>
                <div className="points-stat__label">{t("profile.points")}</div>
              </div>
              <div className="points-stat">
                <div className="points-stat__value" data-testid="profile-rank">
                  {pointsQ.data.rank ?? t("profile.unranked")}
                </div>
                <div className="points-stat__label">{t("profile.rank")}</div>
              </div>
              <div className="points-stat">
                <div className="points-stat__value" data-testid="profile-poi-count">
                  {pointsQ.data.poi_count}
                </div>
                <div className="points-stat__label">{t("profile.poiCount")}</div>
              </div>
              <div className="points-stat">
                <div className="points-stat__value" data-testid="profile-first-finds">
                  {pointsQ.data.first_finds}
                </div>
                <div className="points-stat__label">{t("profile.firstFinds")}</div>
              </div>
            </div>
          )}
          <div className="points-links">
            <Link to="/leaderboard" className="btn btn--ghost btn--small">
              {t("nav.leaderboard")}
            </Link>
            <Link to="/rules" className="btn btn--ghost btn--small">
              {t("nav.rules")}
            </Link>
          </div>
        </div>

        <div className="profile-card" data-testid="stats-card">
          <h2>{t("profile.stats")}</h2>
          {statsQ.isLoading && <div>{t("profile.loadingStats")}</div>}
          {statsQ.error && (
            <div className="profile-error">
              {t("profile.statsFailed", { message: (statsQ.error as Error).message })}
            </div>
          )}
          {stats && (
            <>
              <div className="stats-total">
                <div className="stats-total__big" data-testid="stats-total">
                  {stats.collected} / {stats.total_pois}
                </div>
                <div className="stats-total__label" data-testid="stats-completion">
                  {t("profile.collectedOf", { pct: stats.completion_pct })}
                </div>
                <div className="progress-bar" aria-label="overall completion">
                  <div className="progress-bar__fill" style={{ width: `${stats.completion_pct}%` }} />
                </div>
                <div className="stats-actions">
                  <button className="btn btn--ghost btn--small" onClick={handleShareMap} data-testid="share-map">
                    {t("filter.shareMap")}
                  </button>
                  <button className="btn btn--ghost btn--small" onClick={handleShareStats} data-testid="share-stats">
                    {t("profile.shareStats")}
                  </button>
                  <button className="btn btn--ghost btn--small" onClick={handleExport} data-testid="export-btn">
                    {t("profile.exportJson")}
                  </button>
                </div>
                <div className="hint--muted" data-testid="stats-local">
                  {t("profile.onThisMap", {
                    loaded: pois.length,
                    collected: visitHistory.length,
                  })}
                </div>
              </div>

              <div className="stats-by-category">
                {stats.by_category.map((c) => (
                  <div key={c.slug} className="stats-cat" data-testid={`stat-${c.slug}`}>
                    <div className="stats-cat__header">
                      <span className="stats-cat__dot" style={{ background: c.color }} />
                      <strong>{c.name}</strong>
                      <span className="hint--muted">
                        {c.collected} / {c.total} - {c.completion_pct}%
                      </span>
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
        </div>

        <div className="profile-card" data-testid="history-card">
          <div data-testid="history-section">
            <h2>{t("profile.history")}</h2>
            <div className="hint--muted">{t("profile.historyHint")}</div>
            {visitsUnauthorized ? (
              <div data-testid="history-login-hint">{t("profile.loginForHistory")}</div>
            ) : (
              <>
                <div className="hint--muted" data-testid="history-count">
                  {t("profile.historyCount", { count: visitHistory.length })}
                </div>
                {visitsQ.isLoading && <div>{t("map.loading")}</div>}
                {visitsQ.error && (
                  <div className="profile-error">
                    {t("profile.statsFailed", { message: (visitsQ.error as Error).message })}
                  </div>
                )}
                {!visitsQ.isLoading && !visitsQ.error && visitHistory.length === 0 && (
                  <div className="hint--muted" data-testid="history-empty">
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
                          <span>
                            {entry.visitedAt
                              ? t("profile.visited", {
                                  date: new Date(entry.visitedAt).toLocaleString(),
                                })
                              : t("profile.visitedUnknown")}
                          </span>
                          <Link to={`/?poi=${entry.poiId}`} className="btn btn--ghost btn--small">
                            {t("profile.mapBtn")}
                          </Link>
                          <button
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
        </div>

        <div className="profile-card profile-danger">
          <h3>{t("profile.dangerZone")}</h3>
          <button className="btn btn--ghost btn--small" onClick={handleDelete} data-testid="delete-account">
            {t("profile.deleteAccountGdpr")}
          </button>
          <span className="hint--muted">{t("profile.hardDeleteNote")}</span>
        </div>

        <footer className="profile-footer">
          <span>{t("profile.shareUrlNote")}</span>
          <Link to="/about">{t("nav.about")}</Link>
        </footer>
      </div>
    </div>
  );
}
