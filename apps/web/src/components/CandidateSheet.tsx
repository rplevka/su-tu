import type { StagingCandidatePoint } from "../lib/api";
import { useI18n } from "../i18n/LanguageContext";
import { Sheet } from "./Sheet";

type CandidateSheetProps = {
  candidate: StagingCandidatePoint | null;
  onClose: () => void;
  onApprove: () => void;
  onReject: () => void;
  busy?: boolean;
  error?: string | null;
};

/** Map dialog for a pending staging candidate, with admin review actions. */
export function CandidateSheet({
  candidate,
  onClose,
  onApprove,
  onReject,
  busy = false,
  error = null,
}: CandidateSheetProps) {
  const { t } = useI18n();
  if (!candidate) return null;
  const categoryLabel =
    candidate.category_slug === "soutok"
      ? t("filter.soutok")
      : candidate.category_slug === "pramen"
        ? t("filter.pramen")
        : candidate.category_slug;
  return (
    <Sheet
      title={candidate.name}
      open
      onClose={onClose}
      side="bottom"
      backdrop={false}
      className="poi-sheet candidate-sheet"
    >
      <div className="poi-sheet__body candidate-sheet__body" data-testid="candidate-sheet">
        <div className="poi-sheet__badges">
          <span className="poi-sheet__category candidate-sheet__category">
            {categoryLabel}
          </span>
          <span className="poi-sheet__confidence">{candidate.confidence}</span>
          <span className="admin-badge">#{candidate.id}</span>
        </div>
        <dl className="candidate-sheet__meta">
          <dt>{t("admin.reviewCoords")}</dt>
          <dd>
            {candidate.lat.toFixed(6)}, {candidate.lon.toFixed(6)}
          </dd>
          <dt>{t("admin.reviewSource")}</dt>
          <dd>
            {candidate.source}
            {candidate.source_id ? ` - ${candidate.source_id}` : ""}
          </dd>
          {candidate.reason ? (
            <>
              <dt>{t("admin.reviewReason")}</dt>
              <dd>{candidate.reason}</dd>
            </>
          ) : null}
        </dl>
        {error && (
          <div className="collect-status collect-status--error" role="alert" data-testid="candidate-error">
            {error}
          </div>
        )}
        <div className="candidate-sheet__actions">
          <button
            type="button"
            className="btn btn--primary"
            data-testid="candidate-approve"
            disabled={busy}
            onClick={onApprove}
          >
            {busy ? t("admin.saving") : t("admin.approve")}
          </button>
          <button
            type="button"
            className="btn btn--ghost"
            data-testid="candidate-reject"
            disabled={busy}
            onClick={onReject}
          >
            {t("admin.reject")}
          </button>
        </div>
      </div>
    </Sheet>
  );
}
