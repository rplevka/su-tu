import { useState } from "react";
import type { PoiFeature } from "../lib/api";
import { haversineMeters, mapyCzUrl } from "../lib/api";
import type { GeoPosition } from "../hooks/useGeolocation";
import { categoryTokens } from "@su-tu/shared";

type BottomSheetProps = {
  poi: PoiFeature | null;
  onClose: () => void;
  userPosition: GeoPosition | null;
  isCollected: boolean;
};

export function BottomSheet({ poi, onClose, userPosition, isCollected }: BottomSheetProps) {
  const [copied, setCopied] = useState(false);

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
          <button className="btn btn--primary" onClick={handleCopy}>
            {copied ? "Copied!" : "Copy coords"}
          </button>
          <a className="btn btn--secondary" href={mapyUrl} target="_blank" rel="noopener noreferrer">
            Open in mapy.cz
          </a>
          <button className="btn btn--ghost" onClick={handleShare}>
            Share
          </button>
        </div>

        {distance != null && (
          <div className="bottom-sheet__hint">
            {distance <= (token.defaultRadiusM as number) ? (
              <span className="hint--success">You are within collection radius — you can log visit in the app.</span>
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
