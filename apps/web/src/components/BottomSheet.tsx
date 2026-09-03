import { useEffect, useState } from "react";
import type { PoiFeature, PostVisitInput, VisitSuccess } from "../lib/api";
import { VisitApiError, haversineMeters, mapyCzUrl, postVisit } from "../lib/api";
import type { GeoPosition } from "../hooks/useGeolocation";
import { categoryTokens } from "@su-tu/shared";
import {
  enqueuePendingVisit,
  loadPendingVisits,
  removePendingVisit,
} from "../lib/pendingVisits";

type BottomSheetProps = {
  poi: PoiFeature | null;
  onClose: () => void;
  userPosition: GeoPosition | null;
  isCollected: boolean;
  onCollected?: (visit: VisitSuccess) => void;
};

export function BottomSheet({
  poi,
  onClose,
  userPosition,
  isCollected,
  onCollected,
}: BottomSheetProps) {
  const [copied, setCopied] = useState(false);
  const [collecting, setCollecting] = useState(false);
  const [collectMsg, setCollectMsg] = useState<string | null>(null);
  const [collectOk, setCollectOk] = useState(false);

  const poiId = poi?.properties.id ?? null;
  useEffect(() => {
    setCollecting(false);
    setCollectMsg(null);
    setCollectOk(false);
  }, [poiId]);

  // Replay the pending offline queue on mount with poi set.
  useEffect(() => {
    if (poiId == null) return;
    void flushPendingQueue();
  }, [poiId]);

  const handleCollect = async () => {
    if (!poi || !userPosition || collecting || isCollected) return;
    setCollecting(true);
    setCollectMsg(null);
    setCollectOk(false);
    const clientUuid =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `uuid-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    const payload: PostVisitInput = {
      poi_id: poi.properties.id,
      lat: userPosition.lat,
      lon: userPosition.lon,
      accuracy: userPosition.accuracy,
      timestamp: new Date().toISOString(),
      client_uuid: clientUuid,
      is_mock: userPosition.is_mock,
      speed_mps: userPosition.speed_mps,
    };
    try {
      const visit = await postVisit(payload);
      setCollectOk(true);
      setCollectMsg(
        visit.was_already_collected ? "Already collected." : "Collected.",
      );
      onCollected?.(visit);
      // Replay the queue on next successful collect.
      try {
        await flushPendingQueue();
      } catch {
        // keep success message even if replay fails
      }
    } catch (e) {
      setCollectOk(false);
      if (e instanceof VisitApiError) {
        if (e.status === 401) {
          setCollectMsg("Please log in to collect.");
        } else if (e.status === 429) {
          const wait = e.retryAfter != null ? ` Wait ${e.retryAfter} s.` : "";
          setCollectMsg(`Rate limited.${wait} Try again later.`);
        } else if (
          e.status === 400 &&
          (e.code === "TOO_FAR" ||
            e.code === "BAD_ACCURACY" ||
            e.code === "STALE_FIX" ||
            e.code === "MOCK_LOCATION" ||
            e.code === "TOO_FAST")
        ) {
          setCollectMsg(e.detail);
        } else if (e.status === 404 || e.status === 422) {
          setCollectMsg(e.detail);
        } else {
          setCollectMsg(e.detail || "Collect failed.");
        }
      } else {
        // Network-level failure enqueues the exact payload that was attempted.
        try {
          enqueuePendingVisit(payload);
        } catch {
          // ignore queue persist failure
        }
        setCollectMsg("Saved offline - will sync.");
      }
    } finally {
      setCollecting(false);
    }
  };

  if (!poi) return null;
  const [lon, lat] = poi.geometry.coordinates;
  const props = poi.properties;
  const catKey = props.category_slug as keyof typeof categoryTokens;
  const token = categoryTokens[catKey] ?? { color: "#374151", label: props.category_slug, defaultRadiusM: 50 };
  const distance =
    userPosition != null
      ? haversineMeters({ lat: userPosition.lat, lon: userPosition.lon }, { lat, lon })
      : null;

  const mapyUrl = mapyCzUrl(lon, lat, props.name);

  const handleCopy = async () => {
    const txt = `${lat.toFixed(6)}, ${lon.toFixed(6)}`;
    try {
      await navigator.clipboard.writeText(txt);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // fallback
      window.prompt("Copy coords:", txt);
    }
  };

  const shareUrl = (() => {
    try {
      const u = new URL(window.location.href);
      u.searchParams.set("poi", String(props.id));
      return u.toString();
    } catch {
      return "";
    }
  })();

  const handleShare = async () => {
    if (navigator.share) {
      try {
        await navigator.share({ title: props.name, url: shareUrl });
      } catch {
        // ignore
      }
    } else {
      try {
        await navigator.clipboard.writeText(shareUrl);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      } catch {
        window.prompt("Copy link:", shareUrl);
      }
    }
  };

  const metaEntries = Object.entries(props.metadata ?? {}).filter(([, v]) => v != null && v !== "");

  return (
    <div className="bottom-sheet" data-testid="bottom-sheet">
      <div className="bottom-sheet__header">
        <div className="bottom-sheet__drag" />
        <button className="bottom-sheet__close" onClick={onClose} aria-label="Close">
          ×
        </button>
      </div>

      <div className="bottom-sheet__content">
        <div className="bottom-sheet__category" style={{ background: token.color as string }}>
          {token.label ?? props.category_slug}
          <span className="bottom-sheet__confidence"> · {props.confidence}</span>
        </div>

        <h2 className="bottom-sheet__title">{props.name}</h2>

        {props.description && <p className="bottom-sheet__desc">{props.description}</p>}

        <div className="bottom-sheet__meta">
          <span className="meta-item">
            <strong>ID:</strong> {props.id}
          </span>
          {props.slug && (
            <span className="meta-item">
              <strong>Slug:</strong> {props.slug}
            </span>
          )}
          <span className="meta-item">
            <strong>Source:</strong> {props.source}
          </span>
          <span className="meta-item">
            <strong>Status:</strong> {props.status}
          </span>
          {isCollected && <span className="meta-item meta-item--collected">✓ Collected</span>}
          {!isCollected && <span className="meta-item meta-item--notcollected">○ Not collected</span>}
        </div>

        {metaEntries.length > 0 && (
          <div className="bottom-sheet__metadata">
            <h4>Details</h4>
            <dl>
              {metaEntries.map(([k, v]) => (
                <div key={k} className="metadata-row">
                  <dt>{k}</dt>
                  <dd>{String(v)}</dd>
                </div>
              ))}
            </dl>
          </div>
        )}

        <div className="bottom-sheet__coords">
          <div>
            <strong>Coords:</strong> {lat.toFixed(6)}, {lon.toFixed(6)}
            {distance != null && (
              <span className="distance">
                {" "}
                · {distance < 1000 ? `${distance.toFixed(0)} m` : `${(distance / 1000).toFixed(2)} km`} from you
              </span>
            )}
          </div>
          {userPosition && (
            <div className="accuracy-note">
              Your accuracy: ±{userPosition.accuracy.toFixed(0)} m · target radius: {token.defaultRadiusM} m
            </div>
          )}
        </div>

        <div className="bottom-sheet__actions">
          <button
            className="btn btn--primary"
            onClick={handleCollect}
            disabled={!userPosition || isCollected || collecting}
            data-testid="collect-btn"
            title={
              isCollected
                ? "Already collected"
                : !userPosition
                  ? "Locate yourself to collect"
                  : "Collect this place"
            }
          >
            {isCollected ? "Collected" : collecting ? "Collecting..." : "Collect"}
          </button>
          <button className="btn btn--secondary" onClick={handleCopy}>
            {copied ? "Copied!" : "Copy coords"}
          </button>
          <a className="btn btn--secondary" href={mapyUrl} target="_blank" rel="noopener noreferrer">
            Open in mapy.cz
          </a>
          <button className="btn btn--ghost" onClick={handleShare}>
            Share
          </button>
        </div>

        {collectMsg && (
          <div
            className={collectOk ? "collect-status collect-status--ok" : "collect-status collect-status--error"}
            data-testid="collect-status"
            role="status"
          >
            {collectMsg}
          </div>
        )}
        {!userPosition && !isCollected && (
          <div className="collect-hint" data-testid="collect-hint">
            Locate yourself to enable Collect.
          </div>
        )}

        {distance != null && (
          <div className="bottom-sheet__hint">
            {distance <= (token.defaultRadiusM as number) ? (
              <span className="hint--success">You are within collection radius - you can log visit in the app.</span>
            ) : (
              <span className="hint--muted">
                Move within {token.defaultRadiusM} m to collect. Server checks distance via PostGIS.
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Replay queued offline collects with their original client_uuid.
 * Removes entries on success or on non-retryable 4xx, keeps entries on
 * 429, 5xx or network failure for a later attempt.
 */
export async function flushPendingQueue(): Promise<void> {
  const queued = loadPendingVisits();
  for (const item of queued) {
    try {
      await postVisit(item);
      removePendingVisit(item.client_uuid);
    } catch (e) {
      if (e instanceof VisitApiError) {
        if (e.status === 429) {
          continue;
        }
        if (e.status >= 500) {
          continue;
        }
        if (e.status >= 400 && e.status < 500) {
          removePendingVisit(item.client_uuid);
          continue;
        }
        continue;
      }
      // Network-level failure keeps the entry for later.
      continue;
    }
  }
}
