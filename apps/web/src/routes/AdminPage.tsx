import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  fetchMe,
  listStaging,
  reviewStaging,
  type MeResponse,
  type StagingItem,
} from "../lib/api";

export function AdminPage() {
  const [me, setMe] = useState<MeResponse | null>(null);
  const [meLoading, setMeLoading] = useState(true);
  const [unauthenticated, setUnauthenticated] = useState(false);
  const [items, setItems] = useState<StagingItem[]>([]);
  const [listLoading, setListLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);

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
  }, [loadStaging]);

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

  if (meLoading) {
    return <div style={{ padding: 24 }}>Loading...</div>;
  }

  if (unauthenticated || !me) {
    return (
      <div style={{ padding: 24 }}>
        <h1>Admin</h1>
        <p>
          You are not logged in. <Link to="/profile">Login</Link> to continue.
        </p>
      </div>
    );
  }

  if (me.role !== "admin") {
    return (
      <div style={{ padding: 24 }}>
        <h1>Admin</h1>
        <div data-testid="admin-denied">Access denied - admin role required.</div>
        <p>
          <Link to="/">Back to map</Link>
        </p>
      </div>
    );
  }

  return (
    <div data-testid="admin-page" style={{ padding: 24, maxWidth: 900, margin: "0 auto" }}>
      <header style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <h1>Admin staging review</h1>
        <Link to="/">Back to map</Link>
      </header>
      {error && (
        <div data-testid="admin-error" role="alert" style={{ color: "red", margin: "12px 0" }}>
          {error}
        </div>
      )}
      {listLoading && items.length === 0 ? (
        <div>Loading staging candidates...</div>
      ) : items.length === 0 ? (
        <div>
          <ul data-testid="staging-list" />
          <p>No pending staging candidates.</p>
        </div>
      ) : (
        <ul data-testid="staging-list" style={{ listStyle: "none", padding: 0 }}>
          {items.map((item) => (
            <li
              key={item.id}
              data-testid={`staging-row-${item.id}`}
              style={{ border: "1px solid #ddd", padding: 12, marginBottom: 8 }}
            >
              <div>
                <strong>{item.name}</strong>
              </div>
              <div>
                <span>{item.category_slug}</span> <span>{item.confidence}</span>{" "}
                <span>
                  {item.lat}, {item.lon}
                </span>
              </div>
              <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
                <button
                  type="button"
                  data-testid={`approve-${item.id}`}
                  disabled={busyId === item.id}
                  onClick={() => void handleReview(item.id, "approve")}
                >
                  Approve
                </button>
                <button
                  type="button"
                  data-testid={`reject-${item.id}`}
                  disabled={busyId === item.id}
                  onClick={() => void handleReview(item.id, "reject")}
                >
                  Reject
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
