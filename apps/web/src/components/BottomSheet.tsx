import { useCallback, useEffect, useRef, useState } from "react";
import type { ChangeEvent, PointerEvent as ReactPointerEvent } from "react";
import type {
  PoiFeature,
  PoiVisitBook,
  PostVisitInput,
  RiverSpring,
  VisitSuccess,
} from "../lib/api";
import {
  VisitApiError,
  fetchPoiVisitBook,
  fetchRiverSprings,
  haversineMeters,
  mapyCzUrl,
  postVisit,
  saveVisitReview,
  uploadVisitPhoto,
  visitPhotoUrl,
} from "../lib/api";
import type { GeoPosition } from "../hooks/useGeolocation";
import { TRANSPORT_MODES, categoryTokens, type TransportMode } from "@su-tu/shared";
import { useI18n } from "../i18n/LanguageContext";
import { visitErrorMessageKey } from "../lib/errors";
import { buildPoiShareUrl } from "../lib/share";
import { MAX_VISIT_PHOTOS, fileToVisitPhoto, type VisitPhotoDraft } from "../lib/visitPhotos";
import {
  enqueuePendingVisit,
  loadPendingVisits,
  removePendingVisit,
} from "../lib/pendingVisits";
import { Icon } from "./Icon";
import { RiverSpringLinks } from "./RiverSpringLinks";
import { Sheet } from "./Sheet";
import {
  SHEET_DETENT_THRESHOLD,
  nextSheetDetent,
  type SheetDetent,
} from "./sheetState";

type BottomSheetProps = {
  poi: PoiFeature | null;
  onClose: () => void;
  userPosition: GeoPosition | null;
  isCollected: boolean;
  isAdmin?: boolean;
  pointsValue?: number | null;
  onCollected?: (visit: VisitSuccess) => void;
  onFixPosition?: (poi: PoiFeature) => void;
  onOpenSpring?: (spring: PoiFeature) => void;
};

export function BottomSheet({
  poi,
  onClose,
  userPosition,
  isCollected,
  isAdmin = false,
  pointsValue,
  onCollected,
  onFixPosition,
  onOpenSpring,
}: BottomSheetProps) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  const [collecting, setCollecting] = useState(false);
  const [collectMsg, setCollectMsg] = useState<string | null>(null);
  const [collectOk, setCollectOk] = useState(false);
  const [visitResult, setVisitResult] = useState<VisitSuccess | null>(null);
  const [book, setBook] = useState<PoiVisitBook | null>(null);
  const [bookLoading, setBookLoading] = useState(false);
  const [bookError, setBookError] = useState<string | null>(null);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [reviewRating, setReviewRating] = useState(0);
  const [reviewComment, setReviewComment] = useState("");
  const [reviewSaving, setReviewSaving] = useState(false);
  const [reviewMsg, setReviewMsg] = useState<string | null>(null);
  const [reviewTransport, setReviewTransport] = useState<TransportMode | null>(null);
  const [reviewPhotos, setReviewPhotos] = useState<VisitPhotoDraft[]>([]);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [shareError, setShareError] = useState<string | null>(null);
  const [visitLogOpen, setVisitLogOpen] = useState(false);
  const [riverSprings, setRiverSprings] = useState<RiverSpring[]>([]);
  const [detent, setDetent] = useState<SheetDetent>("peek");
  const dragStartY = useRef<number | null>(null);
  const dragged = useRef(false);

  const poiId = poi?.properties.id ?? null;

  const refreshBook = useCallback(async (id: number) => {
    setBookLoading(true);
    setBookError(null);
    try {
      setBook(await fetchPoiVisitBook(id));
    } catch {
      setBookError("book_failed");
    } finally {
      setBookLoading(false);
    }
  }, []);

  useEffect(() => {
    setCollecting(false);
    setCollectMsg(null);
    setCollectOk(false);
    setVisitResult(null);
    setBook(null);
    setBookError(null);
    setReviewOpen(false);
    setReviewRating(0);
    setReviewComment("");
    setReviewTransport(null);
    setReviewPhotos([]);
    setPhotoError(null);
    setReviewMsg(null);
    setShareError(null);
    setVisitLogOpen(false);
    setDetent("peek");
    dragStartY.current = null;
    dragged.current = false;
  }, [poiId]);

  useEffect(() => {
    if (poiId == null) return;
    void refreshBook(poiId);
  }, [poiId, refreshBook]);

  const poiCategorySlug = poi?.properties.category_slug;
  useEffect(() => {
    setRiverSprings([]);
    if (poiId == null || poiCategorySlug !== "soutok") return;
    let cancelled = false;
    fetchRiverSprings(poiId)
      .then((items) => {
        if (!cancelled) setRiverSprings(items);
      })
      .catch(() => {
        if (!cancelled) setRiverSprings([]);
      });
    return () => {
      cancelled = true;
    };
  }, [poiId, poiCategorySlug]);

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
      setVisitResult(visit);
      setReviewRating(0);
      setReviewComment("");
      setReviewTransport(null);
      setReviewPhotos([]);
      setPhotoError(null);
      setReviewMsg(null);
      setReviewOpen(!visit.was_already_collected);
      setCollectMsg(
        visit.was_already_collected ? t("detail.alreadyCollected") : t("detail.collectedOk"),
      );
      onCollected?.(visit);
      if (typeof poiId === "number") void refreshBook(poiId);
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
        } else if (e.status === 400 || e.status === 404 || e.status === 422) {
          setCollectMsg(t(visitErrorMessageKey(e.code)));
        } else {
          setCollectMsg(t("detail.collectFailed"));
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

  /**
   * Toggle between the peek and tall detents. The click toggle reuses the
   * drag resolver so both gestures share one threshold.
   */
  const toggleDetent = () => {
    setDetent((current) =>
      nextSheetDetent(
        current,
        current === "peek" ? SHEET_DETENT_THRESHOLD : -SHEET_DETENT_THRESHOLD,
      ),
    );
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    dragStartY.current = event.clientY;
    dragged.current = false;
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // pointer capture is best effort
    }
  };

  const handlePointerUp = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (dragStartY.current == null) return;
    const deltaY = dragStartY.current - event.clientY;
    dragStartY.current = null;
    if (Math.abs(deltaY) < SHEET_DETENT_THRESHOLD) return;
    dragged.current = true;
    setDetent((current) => nextSheetDetent(current, deltaY));
  };

  const handleDetentClick = () => {
    if (dragged.current) {
      // The drag already changed the detent. Swallow the follow-up click.
      dragged.current = false;
      return;
    }
    toggleDetent();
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
  const effectiveRadiusM =
    (token.defaultRadiusM as number) + Math.min(userPosition?.accuracy ?? 0, 30);
  const inRange = distance != null && distance <= effectiveRadiusM;
  const outOfRange = distance != null && !inRange;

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
      return buildPoiShareUrl(props.id, window.location.origin);
    } catch {
      return "";
    }
  })();

  const handleShare = async () => {
    setShareError(null);
    if (navigator.share) {
      try {
        await navigator.share({ title: props.name, url: shareUrl });
      } catch (e) {
        const name = (e as { name?: string } | null)?.name;
        if (name !== "AbortError") setShareError(t("detail.shareFailed"));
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

  const handlePhotoPick = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (files.length === 0) return;
    setPhotoError(null);
    const remaining = MAX_VISIT_PHOTOS - reviewPhotos.length;
    if (remaining <= 0) {
      setPhotoError(t("detail.photoLimit"));
      return;
    }
    if (files.length > remaining) setPhotoError(t("detail.photoLimit"));
    try {
      const drafts = await Promise.all(
        files.slice(0, remaining).map((file) => fileToVisitPhoto(file)),
      );
      setReviewPhotos((current) => [...current, ...drafts].slice(0, MAX_VISIT_PHOTOS));
    } catch {
      setPhotoError(t("detail.photoInvalid"));
    }
  };

  const handleSaveReview = async () => {
    if (!visitResult || reviewRating < 1 || reviewSaving) return;
    setReviewSaving(true);
    setReviewMsg(null);
    try {
      await saveVisitReview(visitResult.id, {
        rating: reviewRating,
        comment: reviewComment,
        transport: reviewTransport,
      });
    } catch {
      setReviewMsg(t("detail.reviewFailed"));
      setReviewSaving(false);
      return;
    }

    let uploaded = 0;
    try {
      for (const photo of reviewPhotos) {
        await uploadVisitPhoto(visitResult.id, photo.image_base64);
        uploaded += 1;
      }
      setReviewMsg(t("detail.reviewSaved"));
      setReviewOpen(false);
      setReviewTransport(null);
      setReviewPhotos([]);
      setPhotoError(null);
      if (typeof poiId === "number") void refreshBook(poiId);
    } catch {
      setReviewPhotos(reviewPhotos.slice(uploaded));
      setReviewMsg(t("detail.photoUploadFailed"));
      if (typeof poiId === "number") void refreshBook(poiId);
    } finally {
      setReviewSaving(false);
    }
  };

  const metaEntries = Object.entries(props.metadata ?? {}).filter(([, v]) => v != null && v !== "");
  const peek = detent === "peek";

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
    <>
    <Sheet
      title={props.name}
      open
      onClose={onClose}
      side="bottom"
      backdrop={false}
      className={`poi-sheet poi-sheet--${detent}`}
    >
      <div className="poi-sheet__body" data-testid="bottom-sheet">
        <button
          type="button"
          className="poi-sheet__detent"
          onClick={handleDetentClick}
          onPointerDown={handlePointerDown}
          onPointerUp={handlePointerUp}
          onPointerCancel={() => {
            dragStartY.current = null;
            dragged.current = false;
          }}
          aria-expanded={!peek}
          aria-controls="poi-sheet-details"
          aria-label={peek ? t("detail.expandSheet") : t("detail.collapseSheet")}
          data-testid={peek ? "sheet-expand" : "sheet-collapse"}
        >
          <Icon
            name="chevron-right"
            size={18}
            className={`poi-sheet__chevron${peek ? " poi-sheet__chevron--up" : ""}`}
          />
          <span className="poi-sheet__detent-label">
            {peek ? t("detail.expandSheet") : t("detail.collapseSheet")}
          </span>
        </button>

        <div className="poi-sheet__summary">
          <div className="poi-sheet__badges">
            <span
              className="poi-sheet__category"
              style={{ background: token.color as string }}
            >
              {props.category_slug === "soutok"
                ? t("filter.soutok")
                : props.category_slug === "pramen"
                  ? t("filter.pramen")
                  : (token.label ?? props.category_slug)}
            </span>
            <span className="poi-sheet__confidence">{props.confidence}</span>
            {isCollected ? (
              <span className="poi-sheet__collected poi-sheet__collected--yes">
                <Icon name="check" size={14} />
                {t("detail.collectedBadge")}
              </span>
            ) : (
              <span className="poi-sheet__collected">{t("detail.notCollectedBadge")}</span>
            )}
          </div>

          {pointsValue != null && (
            <div className="poi-sheet__points" data-testid="points-value">
              <strong>{t("detail.pointsValue")}: {pointsValue}</strong>
              <span className="hint--muted"> - {t("detail.pointsValueHint")}</span>
            </div>
          )}

          {distance != null && (
            <div className="poi-sheet__distance">
              {distance < 1000
                ? `${distance.toFixed(0)} m`
                : t("detail.distanceKm", { km: (distance / 1000).toFixed(2) })}{" "}
              {t("detail.fromYou")}
            </div>
          )}

          {distance != null && !isCollected && inRange && (
            <div className="collect-distance-ok" data-testid="collect-distance-ok">
              {t("detail.withinRadius")}
            </div>
          )}

          {outOfRange && !isCollected && (
            <div
              className="collect-distance-warning"
              data-testid="collect-distance-warning"
              role="alert"
            >
              <strong>{t("detail.errorTooFar")}</strong>
              <span>{t("detail.moveWithin", { radius: Math.round(effectiveRadiusM) })}</span>
            </div>
          )}

          {props.description && <p className="poi-sheet__desc">{props.description}</p>}

          <RiverSpringLinks springs={riverSprings} onOpenSpring={onOpenSpring} />

          <button
            type="button"
            className="poi-sheet__visit-log-btn"
            data-testid="open-visit-log"
            onClick={() => setVisitLogOpen(true)}
          >
            <Icon name="list" size={16} />
            {book ? t("detail.bookOpen", { count: book.visit_count }) : t("detail.bookTitle")}
          </button>
        </div>

        <div className="poi-sheet__actions">
          <button
            type="button"
            className="btn btn--primary poi-sheet__collect"
            onClick={handleCollect}
            disabled={!userPosition || isCollected || collecting || outOfRange}
            data-testid="collect-btn"
            title={
              isCollected
                ? t("detail.collectedTitle")
                : outOfRange
                  ? t("detail.errorTooFar")
                  : !userPosition
                    ? t("detail.locateTitle")
                    : t("detail.collectTitle")
            }
          >
            <Icon name="check" size={18} />
            {isCollected
              ? t("detail.collectedBtn")
              : collecting
                ? t("detail.collecting")
                : t("detail.collect")}
          </button>

          {!userPosition && !isCollected && (
            <div className="collect-hint" data-testid="collect-hint">
              {t("detail.locateToEnable")}
            </div>
          )}

          {collectMsg && (
            <div
              className={collectOk ? "collect-status collect-status--ok" : "collect-status collect-status--error"}
              data-testid="collect-status"
              role={collectOk ? "status" : "alert"}
            >
              {collectMsg}
            </div>
          )}

          {isAdmin && onFixPosition && (
            <button
              type="button"
              className="btn btn--secondary poi-sheet__fix-position"
              data-testid="fix-position-btn"
              onClick={() => onFixPosition(poi)}
            >
              <Icon name="map" size={18} />
              <span>{t("detail.fixPosition")}</span>
            </button>
          )}

          <div className="poi-sheet__secondary">
            <button type="button" className="btn btn--secondary" onClick={handleCopy}>
              <Icon name="copy" size={18} />
              <span>{copied ? t("detail.copied") : t("detail.copyCoords")}</span>
            </button>
            <a
              className="btn btn--secondary"
              href={mapyUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              <Icon name="map" size={18} />
              <span>{t("detail.openInMapy")}</span>
            </a>
            <button
              type="button"
              className="btn btn--secondary"
              data-testid="share-poi-button"
              onClick={() => void handleShare()}
            >
              <Icon name="share" size={18} />
              <span>{t("detail.share")}</span>
            </button>
          </div>
          {shareError && (
            <div
              className="collect-status collect-status--error"
              data-testid="share-error"
              role="alert"
            >
              {shareError}
            </div>
          )}
        </div>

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

        {reviewOpen && visitResult && (
          <div className="visit-review" data-testid="review-form">
            <div className="visit-review__title">{t("detail.reviewPrompt")}</div>
            <div className="visit-review__stars" role="radiogroup" aria-label={t("detail.reviewRating")}>
              {[1, 2, 3, 4, 5].map((star) => (
                <button
                  key={star}
                  type="button"
                  className={`visit-review__star${reviewRating >= star ? " visit-review__star--active" : ""}`}
                  aria-label={t("detail.reviewStarLabel", { stars: star })}
                  aria-checked={reviewRating === star}
                  role="radio"
                  data-testid={`review-star-${star}`}
                  onClick={() => setReviewRating(star)}
                >
                  ★
                </button>
              ))}
            </div>
            <div className="visit-review__transport" role="radiogroup" aria-label={t("detail.reviewTransport")}>
              <div className="visit-review__label">{t("detail.reviewTransport")}</div>
              <div className="visit-review__transport-options">
                {TRANSPORT_MODES.map(({ value, emoji, labelKey }) => (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={reviewTransport === value}
                    className={`visit-review__transport-btn${reviewTransport === value ? " visit-review__transport-btn--active" : ""}`}
                    data-testid={`review-transport-${value}`}
                    onClick={() =>
                      setReviewTransport((current) => (current === value ? null : value))
                    }
                  >
                    <span aria-hidden="true">{emoji}</span> {t(labelKey)}
                  </button>
                ))}
              </div>
            </div>
            <div className="visit-review__photos">
              <div className="visit-review__label">
                {t("detail.reviewPhotos")} ({reviewPhotos.length}/{MAX_VISIT_PHOTOS})
              </div>
              <label className="visit-review__photo-pick btn btn--secondary btn--small">
                {t("detail.addPhotos")}
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  multiple
                  data-testid="review-photos-input"
                  disabled={reviewSaving || reviewPhotos.length >= MAX_VISIT_PHOTOS}
                  onChange={(event) => void handlePhotoPick(event)}
                />
              </label>
              {photoError && (
                <div className="visit-review__photo-error" role="alert" data-testid="review-photo-error">
                  {photoError}
                </div>
              )}
              {reviewPhotos.length > 0 && (
                <div className="visit-review__photo-list">
                  {reviewPhotos.map((photo, index) => (
                    <div
                      key={`${index}-${photo.preview_url.slice(-16)}`}
                      className="visit-review__photo"
                      data-testid={`review-photo-preview-${index}`}
                    >
                      <img src={photo.preview_url} alt={t("detail.reviewPhotos")} />
                      <button
                        type="button"
                        className="visit-review__photo-remove"
                        data-testid={`review-photo-remove-${index}`}
                        aria-label={t("detail.removePhoto")}
                        onClick={() =>
                          setReviewPhotos((current) =>
                            current.filter((_, itemIndex) => itemIndex !== index),
                          )
                        }
                      >
                        ×
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <label className="visit-review__label" htmlFor="visit-review-comment">
              {t("detail.reviewComment")}
            </label>
            <textarea
              id="visit-review-comment"
              className="visit-review__comment"
              data-testid="review-comment"
              maxLength={500}
              rows={3}
              value={reviewComment}
              onChange={(event) => setReviewComment(event.target.value)}
            />
            <div className="visit-review__actions">
              <button
                type="button"
                className="btn btn--primary btn--small"
                data-testid="review-save"
                disabled={reviewRating < 1 || reviewSaving}
                onClick={() => void handleSaveReview()}
              >
                {t("detail.reviewSave")}
              </button>
              <button
                type="button"
                className="btn btn--ghost btn--small"
                data-testid="review-skip"
                disabled={reviewSaving}
                onClick={() => {
                  setReviewOpen(false);
                  setReviewMsg(null);
                }}
              >
                {t("detail.reviewSkip")}
              </button>
            </div>
          </div>
        )}

        {reviewMsg && (
          <div className="visit-review__msg" data-testid="review-msg" role="status">
            {reviewMsg}
          </div>
        )}

        <div
          id="poi-sheet-details"
          className="poi-sheet__details"
          hidden={peek}
        >
          <div className="poi-sheet__meta">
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
          </div>

          {metaEntries.length > 0 && (
            <details className="poi-sheet__metadata">
              <summary>{t("detail.details")}</summary>
              <dl>
                {metaEntries.map(([k, v]) => (
                  <div key={k} className="metadata-row">
                    <dt>{k}</dt>
                    <dd>{String(v)}</dd>
                  </div>
                ))}
              </dl>
            </details>
          )}

          <div className="poi-sheet__coords">
            <div>
              <strong>{t("detail.coords")}</strong> {lat.toFixed(6)}, {lon.toFixed(6)}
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

        </div>
      </div>
    </Sheet>
    <Sheet
      title={t("detail.bookTitle")}
      open={visitLogOpen}
      onClose={() => setVisitLogOpen(false)}
      side="bottom"
      className="visit-log-sheet"
    >
      <div className="visit-log" data-testid="visit-log-screen">
                  <div className="visit-book" data-testid="visit-book">
            {bookLoading && <div className="visit-book__muted">{t("common.loading")}</div>}
            {bookError && (
              <div className="visit-book__error" role="alert">{t("detail.bookFailed")}</div>
            )}
            {book && (
              <>
                <div className="visit-book__count" data-testid="visit-book-count">
                  {t("detail.bookCount", { count: book.visit_count })}
                </div>
                {book.last_visit_at && (
                  <div className="visit-book__last" data-testid="visit-book-last">
                    {t("detail.bookLastVisit", {
                      date: new Date(book.last_visit_at).toLocaleDateString(),
                    })}
                  </div>
                )}
                {book.entries === undefined ? (
                  <div className="visit-book__login" data-testid="visit-book-login">
                    {t("detail.bookLoginHint")}
                  </div>
                ) : book.entries.length === 0 ? (
                  <div className="visit-book__empty">{t("detail.bookEmpty")}</div>
                ) : (
                  <>
                    {book.average_rating != null && (
                      <div className="visit-book__average" data-testid="visit-book-average">
                        {t("detail.bookAverage", {
                          avg: book.average_rating,
                          count: book.rating_count ?? 0,
                        })}
                      </div>
                    )}
                    <ul className="visit-book__list">
                      {book.entries.map((entry) => (
                        <li
                          key={entry.visit_id}
                          className="visit-book__entry"
                          data-testid={`visit-entry-${entry.visit_id}`}
                        >
                          <div className="visit-book__head">
                            <strong>{entry.display_name}</strong>
                            {entry.is_mine && (
                              <span className="visit-book__mine">
                                {t("detail.reviewMine")}
                              </span>
                            )}
                            {entry.visited_at && (
                              <span className="visit-book__date">
                                {new Date(entry.visited_at).toLocaleDateString()}
                              </span>
                            )}
                          </div>
                          {entry.rating != null && (
                            <div
                              className="visit-book__stars"
                              aria-label={t("detail.reviewStarLabel", {
                                stars: entry.rating,
                              })}
                            >
                              {"★".repeat(entry.rating)}
                              {"☆".repeat(5 - entry.rating)}
                            </div>
                          )}
                          {entry.transport && (() => {
                            const mode = TRANSPORT_MODES.find(
                              (item) => item.value === entry.transport,
                            );
                            if (!mode) return null;
                            return (
                              <div
                                className="visit-book__transport"
                                data-testid={`visit-book-transport-${entry.visit_id}`}
                              >
                                <span aria-hidden="true">{mode.emoji}</span> {t(mode.labelKey)}
                              </div>
                            );
                          })()}
                          {entry.comment && (
                            <p className="visit-book__comment">{entry.comment}</p>
                          )}
                          {entry.photos && entry.photos.length > 0 && (
                            <div className="visit-book__photos" aria-label={t("detail.visitPhotos")}>
                              {entry.photos.map((photo) => (
                                <a
                                  key={photo.id}
                                  className="visit-book__photo"
                                  href={visitPhotoUrl(photo.id)}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                >
                                  <img
                                    src={visitPhotoUrl(photo.id)}
                                    alt={t("detail.visitPhotos")}
                                    loading="lazy"
                                    width={photo.width}
                                    height={photo.height}
                                  />
                                </a>
                              ))}
                            </div>
                          )}
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </>
            )}
          </div>
      </div>
    </Sheet>
    </>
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
