import { useEffect } from "react";
import type { ReactNode } from "react";
import { useI18n } from "../i18n/LanguageContext";
import { Icon } from "./Icon";

export type SheetSide = "bottom" | "left";

export type SheetProps = {
  title: string;
  open: boolean;
  onClose: () => void;
  side?: SheetSide;
  backdrop?: boolean;
  children: ReactNode;
  className?: string;
};

/**
 * Fixed overlay with a backdrop and a dialog panel.
 * Rendered inline, without a portal, so it stays inside the page root.
 * With `backdrop={false}` the overlay is transparent and click-through,
 * which keeps the map usable behind the POI sheet.
 */
export function Sheet({
  title,
  open,
  onClose,
  side = "bottom",
  backdrop = true,
  children,
  className,
}: SheetProps) {
  const { t } = useI18n();

  useEffect(() => {
    if (!open) return;
    if (typeof window === "undefined") return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const overlayClass = backdrop
    ? "sheet-overlay"
    : "sheet-overlay sheet-overlay--clear";
  const panelClass = ["sheet", `sheet--${side}`, className]
    .filter(Boolean)
    .join(" ");

  return (
    <div
      className={overlayClass}
      data-testid="sheet-overlay"
      onClick={(event) => {
        if (!backdrop) return;
        if (event.target !== event.currentTarget) return;
        onClose();
      }}
    >
      <div
        className={panelClass}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <header className="sheet__header">
          {side === "bottom" && <div className="sheet__handle" aria-hidden="true" />}
          <h2 className="sheet__title">{title}</h2>
          <button
            type="button"
            className="icon-button sheet__close"
            onClick={onClose}
            aria-label={t("map.close")}
          >
            <Icon name="close" size={20} />
          </button>
        </header>
        <div className="sheet__content">{children}</div>
      </div>
    </div>
  );
}
