import { useEffect, useState } from "react";
import type { PoiFeature, PostVisitInput, VisitSuccess } from "../lib/api";
import { VisitApiError, haversineMeters, mapyCzUrl, postVisit } from "../lib/api";
import { cooldownMessage } from "../lib/gamification";
import type { GeoPosition } from "../hooks/useGeolocation";
import { categoryTokens } from "@su-tu/shared";
import { useI18n } from "../i18n/LanguageContext";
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
  const { t, locale } = useI18n();
  const [copied, setCopied] = useState(false);
  const [collecting, setCollecting] = useState(false);
  const [collectMsg, setCollectMsg] = useState<string | null>(null);
  const [collectOk, setCollectOk] = useState(false);
  const [visitResult, setVisitResult] = useState<VisitSuccess | null>(null);

  const poiId = poi?.properties.id ?? null;
  useEffect(() => {
    setCollecting(false);
    setCollectMsg(null);
    setCollectOk(false);
    setVisitResult(null);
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
    setVisitResult(null);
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
      setVisitResult(visit);
      setCollectMsg(
        visit.was_already_collected ? t("detail.alreadyCollected") : t("detail.collectedOk"),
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
          setCollectMsg(t("detail.loginToCollect"));
        } else if (e.status === 429) {
          setCollectMsg(
            e.retryAfter != null
              ? t("detail.rateLimitedWait", { seconds: e.retryAfter })
              : t("detail.rateLimited"),
          );
        } else if (e.status === 409 || e.code === "REVISIT_COOLDOWN") {
          setCollectMsg(cooldownMessage(e, t, locale));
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
          setCollectMsg(e.detail || t("detail.collectFailed"));
        }
      } else {
        // Network-level failure enqueues the exact payload that was attempted.
        try {
          enqueuePendingVisit(payload);
        } catch {
          // ignore queue persist failure
        }
        setCollectMsg(t("detail.savedOffline"));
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
      window.prompt(t("common.copyCoords"), txt);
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
        window.prompt(t("common.copyLink"), shareUrl);
      }
    }
  };

  const metaEntries = Object.entries(props.metadata ?? {}).filter(([, v]) => v != null && v !== "");

  const rankNote = visitResult?.revisit_capped
    ? null
    : visitResult && (visitResult.points_breakdown?.revisit_awarded ?? 0) > 0
      ? t("detail.revisitNote")
      : visitResult?.visit_rank === 1
        ? t("detail.firstFinder")
        : visitResult?.visit_rank != null && visitResult.visit_rank <= 10
          ? t("detail.topTen")
          : visitResult
            ? t("detail.regularFinder")
            : null;

  return (
    <div className="bottom-sheet" data-testid="bottom-sheet">
      <div className="bottom-sheet__header">
        <div className="bottom-sheet__drag" />
        <button className="bottom-sheet__close" onClick={onClose} aria-label={t("map.close")}>
          ×
        </button>
      </div>

      <div className="bottom-sheet__content">
        <div className="bottom-sheet__category" style={{ background: token.color as string }}>
          {props.category_slug === "soutok"
            ? t("filter.soutok")
            : props.category_slug === "pramen"
              ? t("filter.pramen")
              : (token.label ?? props.category_slug)}
          <span className="bottom-sheet__confidence"> · {props.confidence}</span>
        </div>

        <h2 className="bottom-sheet__title">{props.name}</h2>

        {props.description && <p className="bottom-sheet__desc">{props.description}</p>}

        <div className="bottom-sheet__meta">
          <span className="meta-item">
            <strong>{t("detail.id")}</strong> {props.id}
          </span>
          {props.slug && (
            <span className="meta-item">
              <strong>{t("detail.slug")}</strong> {props.slug}
            </span>
          )}
          <span className="meta-item">
            <strong>{t("detail.source")}</strong> {props.source}
          </span>
          <span className="meta-item">
            <strong>{t("detail.status")}</strong> {props.status}
          </span>
          {isCollected && (
            <span className="meta-item meta-item--collected">✓ {t("detail.collectedBadge")}</span>
          )}
          {!isCollected && (
            <span className="meta-item meta-item--notcollected">
              ○ {t("detail.notCollectedBadge")}
            </span>
          )}
        </div>

        {props.points_value != null && (
          <div className="bottom-sheet__points" data-testid="points-value">
            <strong>{t("detail.pointsValue")}: {props.points_value}</strong>
            <span className="hint--muted"> - {t("detail.pointsValueHint")}</span>
          </div>
        )}

        {metaEntries.length > 0 && (
          <div className="bottom-sheet__metadata">
            <h4>{t("detail.details")}</h4>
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
            <strong>{t("detail.coords")}</strong> {lat.toFixed(6)}, {lon.toFixed(6)}
            {distance != null && (
              <span className="distance">
                {" "}
                ·{" "}
                {distance < 1000
                  ? `${distance.toFixed(0)} m`
                  : t("detail.distanceKm", { km: (distance / 1000).toFixed(2) })}{" "}
                {t("detail.fromYou")}
              </span>
            )}
          </div>
          {userPosition && (
            <div className="accuracy-note">
              {t("detail.yourAccuracy", {
                accuracy: userPosition.accuracy.toFixed(0),
                radius: token.defaultRadiusM,
              })}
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
                ? t("detail.collectedTitle")
                : !userPosition
                  ? t("detail.locateTitle")
                  : t("detail.collectTitle")
            }
          >
            {isCollected
              ? t("detail.collectedBtn")
              : collecting
                ? t("detail.collecting")
                : t("detail.collect")}
          </button>
          <button className="btn btn--secondary" onClick={handleCopy}>
            {copied ? t("detail.copied") : t("detail.copyCoords")}
          </button>
          <a className="btn btn--secondary" href={mapyUrl} target="_blank" rel="noopener noreferrer">
            {t("detail.openInMapy")}
          </a>
          <button className="btn btn--ghost" onClick={handleShare}>
            {t("detail.share")}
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

        {visitResult && (
          <div className="visit-points" data-testid="visit-points">
            <div className="visit-points__award">
              <strong>
                {t("detail.visitPoints", { points: visitResult.points_awarded ?? 0 })}
              </strong>
              {visitResult.visit_rank != null && (
                <span className="visit-points__rank" data-testid="visit-rank">
                  {t("detail.visitRank", { rank: visitResult.visit_rank })}
                </span>
              )}
              {rankNote && <span className="visit-points__note">{rankNote}</span>}
            </div>
            {visitResult.revisit_capped && (
              <div className="visit-points__capped" data-testid="revisit-capped">
                {t("detail.revisitCapped")}
              </div>
            )}
            {visitResult.next_revisit_at && (
              <div className="visit-points__next" data-testid="next-revisit">
                {t("detail.nextRevisit", {
                  date: new Date(visitResult.next_revisit_at).toLocaleString(),
                })}
              </div>
            )}
          </div>
        )}
        {!userPosition && !isCollected && (
          <div className="collect-hint" data-testid="collect-hint">
            {t("detail.locateToEnable")}
          </div>
        )}

        {distance != null && (
          <div className="bottom-sheet__hint">
            {distance <= (token.defaultRadiusM as number) ? (
              <span className="hint--success">{t("detail.withinRadius")}</span>
            ) : (
              <span className="hint--muted">
                {t("detail.moveWithin", { radius: token.defaultRadiusM as number })}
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
