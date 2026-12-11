import { useEffect, useRef } from "react";
import type { ReactNode } from "react";
import { useI18n } from "../i18n/LanguageContext";
import { getTabbableElements, nextTrapIndex } from "./focusTrap";
import { Icon } from "./Icon";

export type SheetSide = "bottom" | "left";

export type SheetProps = {
  title: string;
  open: boolean;
  onClose: () => void;
  side?: SheetSide;
  backdrop?: boolean;
  modal?: boolean;
  children: ReactNode;
  className?: string;
};

/**
 * Fixed overlay with a backdrop and a dialog panel.
 * Rendered inline, without a portal, so it stays inside the page root.
 * With `backdrop={false}` the overlay is transparent and click-through,
 * which keeps the map usable behind the POI sheet.
 *
 * `modal` defaults to `backdrop`. While modal and open the panel traps
 * keyboard focus and `aria-modal` stays honest: Tab and Shift+Tab cycle
 * inside, and focus returns to the trigger on close. With `modal={false}`
 * the sheet stays a non-modal dialog, so the map and the rest of the page
 * remain keyboard reachable. Escape and backdrop clicks still close it.
 */
export function Sheet({
  title,
  open,
  onClose,
  side = "bottom",
  backdrop = true,
  modal = backdrop,
  children,
  className,
}: SheetProps) {
  const { t } = useI18n();
  const panelRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    if (typeof document === "undefined") return;
    const panel = panelRef.current;
    if (!panel) return;

    let previouslyFocused: HTMLElement | null = null;
    if (modal) {
      previouslyFocused =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
      const initialTarget = getTabbableElements(panel)[0] ?? panel;
      initialTarget.focus();
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onCloseRef.current();
        return;
      }
      if (!modal) return;
      if (event.key !== "Tab") return;

      const items = getTabbableElements(panel);
      if (items.length === 0) {
        event.preventDefault();
        panel.focus();
        return;
      }

      const activeIndex = items.indexOf(document.activeElement as HTMLElement);
      const wraps =
        activeIndex === -1 ||
        (event.shiftKey && activeIndex === 0) ||
        (!event.shiftKey && activeIndex === items.length - 1);
      if (!wraps) return;

      event.preventDefault();
      const nextIndex = nextTrapIndex(items.length, activeIndex, event.shiftKey);
      items[nextIndex]?.focus();
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      if (previouslyFocused?.isConnected) previouslyFocused.focus();
    };
  }, [open, modal]);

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
        ref={panelRef}
        className={panelClass}
        role="dialog"
        aria-modal={modal ? "true" : undefined}
        aria-label={title}
        tabIndex={-1}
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
