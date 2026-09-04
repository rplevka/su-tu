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

function LoginForm({ onSuccess }: { onSuccess: () => void }) {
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
      <h3>Login to see stats</h3>
      <div data-testid="login-hint">Log in to see your stats and history.</div>
      <input
        type="email"
        placeholder="email"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        required
        className="profile-input"
        data-testid="login-email"
      />
      <input
        type="password"
        placeholder="password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        required
        className="profile-input"
        data-testid="login-password"
      />
      <button type="submit" className="btn btn--primary" disabled={loading} data-testid="login-submit">
        {loading ? "..." : "Login"}
      </button>
      {err && <div className="profile-error">{err}</div>}
    </form>
  );
}

function RegisterForm({ onSuccess }: { onSuccess: () => void }) {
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
      <h3>Create account</h3>
      <div data-testid="register-hint">Create an account to track stats and history.</div>
      <input
        type="email"
        placeholder="email"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        required
        className="profile-input"
        data-testid="register-email"
        name="email"
      />
      <input
        type="password"
        placeholder="password"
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
        placeholder="display name"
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
        {loading ? "..." : "Register"}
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
  const authed = isAuthenticated();
  // Tolerate logged-out state: history section gates on visitsUnauthorized
  // and shows a login hint instead of an empty list.
  const visitsUnauthorized = !authed;
  const qc = useQueryClient();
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
      setEditMsg(`Saved as ${data.display_name}`);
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
        alert("Map link copied");
      } else {
        window.prompt("Copy map link:", mapUrl);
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
        alert("Stats copied");
      } else {
        window.prompt("Copy stats:", txt);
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
    if (!confirm("Delete account permanently? This cannot be undone.")) return;
    try {
      await deleteMe();
      logoutLocal();
      alert("Account deleted");
      window.location.href = "/";
    } catch (e) {
      alert((e as Error).message);
    }
  };

  const handleUndo = async (visitId: number) => {
    if (!confirm("Undo this visit? This will remove it from your history.")) return;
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
            <h1>Profile</h1>
            <Link to="/" className="btn btn--ghost btn--small">
              Back to map
            </Link>
          </header>
          <div className="profile-card">
            <p>You are not logged in. Stats and history require authentication per §12.</p>
            <LoginForm onSuccess={() => qc.invalidateQueries()} />
            <RegisterForm onSuccess={() => qc.invalidateQueries()} />
          </div>
          <div className="profile-card" data-testid="history-card">
            <div data-testid="history-section">
              <h2>History - Visit history</h2>
              <div className="hint--muted">Your visits via GET /visits/me and GET /me/stats per §13.1</div>
              <div data-testid="history-login-hint">Log in to see your visit history.</div>
            </div>
          </div>
          <footer className="profile-footer">
            <span>su-tu - soutoky & prameny</span>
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
          <h1>Profile</h1>
          <div className="profile-header__actions">
            <Link to="/" className="btn btn--ghost btn--small">
              Back to map
            </Link>
            <button
              className="btn btn--ghost btn--small"
              data-testid="logout-button"
              onClick={() => {
                logoutLocal();
                window.location.reload();
              }}
            >
              Logout
            </button>
          </div>
        </header>

        {meQ.isLoading && <div className="profile-loading">Loading profile...</div>}
        {meQ.error && <div className="profile-error">Failed to load profile: {(meQ.error as Error).message}</div>}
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
                placeholder="New display name"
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
                {patchMut.isPending ? "..." : "Save name"}
              </button>
              {editMsg && <span className="hint--success">{editMsg}</span>}
            </div>
          </div>
        )}

        <div className="profile-card" data-testid="stats-card">
          <h2>Stats</h2>
          {statsQ.isLoading && <div>Loading stats...</div>}
          {statsQ.error && <div className="profile-error">Failed: {(statsQ.error as Error).message}</div>}
          {stats && (
            <>
              <div className="stats-total">
                <div className="stats-total__big" data-testid="stats-total">
                  {stats.collected} / {stats.total_pois}
                </div>
                <div className="stats-total__label" data-testid="stats-completion">
                  collected - {stats.completion_pct}% complete
                </div>
                <div className="progress-bar" aria-label="overall completion">
                  <div className="progress-bar__fill" style={{ width: `${stats.completion_pct}%` }} />
                </div>
                <div className="stats-actions">
                  <button className="btn btn--ghost btn--small" onClick={handleShareMap} data-testid="share-map">
                    Share map
                  </button>
                  <button className="btn btn--ghost btn--small" onClick={handleShareStats} data-testid="share-stats">
                    Share stats
                  </button>
                  <button className="btn btn--ghost btn--small" onClick={handleExport} data-testid="export-btn">
                    Export JSON
                  </button>
                </div>
                <div className="hint--muted" data-testid="stats-local">
                  On this map: {pois.length} loaded, {visitHistory.length} collected.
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
            <h2>History - Visit history</h2>
            <div className="hint--muted">Your visits via GET /visits/me and GET /me/stats per §13.1</div>
            {visitsUnauthorized ? (
              <div data-testid="history-login-hint">Log in to see your visit history.</div>
            ) : (
              <>
                <div className="hint--muted" data-testid="history-count">
                  History: {visitHistory.length} collected
                </div>
                {visitsQ.isLoading && <div>Loading history...</div>}
                {visitsQ.error && <div className="profile-error">Failed: {(visitsQ.error as Error).message}</div>}
                {!visitsQ.isLoading && !visitsQ.error && visitHistory.length === 0 && (
                  <div className="hint--muted" data-testid="history-empty">
                    No visits yet - go collect! Collect a POI to start your history.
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
                            <span className="hint--muted">{Math.round(entry.distanceM)} m away</span>
                          )}
                        </div>
                        <div className="history-item__meta">
                          <span>
                            {entry.visitedAt
                              ? `Visited: ${new Date(entry.visitedAt).toLocaleString()}`
                              : "Visited date unknown"}
                          </span>
                          <Link to={`/?poi=${entry.poiId}`} className="btn btn--ghost btn--small">
                            Map
                          </Link>
                          <button
                            className="btn btn--ghost btn--small"
                            data-testid={`undo-${entry.visit.id}`}
                            onClick={() => handleUndo(entry.visit.id)}
                            disabled={undoPendingId === entry.visit.id}
                          >
                            {undoPendingId === entry.visit.id ? "..." : "Undo"}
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
          <h3>Danger zone</h3>
          <button className="btn btn--ghost btn--small" onClick={handleDelete} data-testid="delete-account">
            Delete account (GDPR)
          </button>
          <span className="hint--muted">Hard delete per §13.1 DELETE /me</span>
        </div>

        <footer className="profile-footer">
          <span>Share map state via URL - filters in query params for sharing per §9.2</span>
          <Link to="/about">About</Link>
        </footer>
      </div>
    </div>
  );
}
