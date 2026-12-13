import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { isRenderedTabbable, nextTrapIndex } from "./focusTrap";
import { Sheet } from "./Sheet";
import { nextSheetDetent } from "./sheetState";

const sheetSource = readFileSync(new URL("./Sheet.tsx", import.meta.url), "utf8");

describe("Sheet", () => {
  it("renders an accessible dialog when open", () => {
    const html = renderToStaticMarkup(
      <Sheet title="Filters" open onClose={() => undefined}>
        <p>content</p>
      </Sheet>,
    );
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain("Filters");
  });
  it("renders nothing when closed", () => {
    expect(renderToStaticMarkup(
      <Sheet title="Filters" open={false} onClose={() => undefined}>
        <p>content</p>
      </Sheet>,
    )).toBe("");
  });
  it("snaps between peek and tall", () => {
    expect(nextSheetDetent("peek", 120)).toBe("tall");
    expect(nextSheetDetent("tall", -120)).toBe("peek");
    expect(nextSheetDetent("peek", 20)).toBe("peek");
  });
  it("snaps at exactly the 80 px threshold", () => {
    expect(nextSheetDetent("peek", 80)).toBe("tall");
    expect(nextSheetDetent("tall", -80)).toBe("peek");
  });
  it("keeps click-through overlay when backdrop is false", () => {
    const html = renderToStaticMarkup(
      <Sheet title="POI" open onClose={() => undefined} backdrop={false}>
        <p>content</p>
      </Sheet>,
    );
    expect(html).toContain("sheet-overlay--clear");
  });
  it("is modal by default", () => {
    const html = renderToStaticMarkup(
      <Sheet title="Filters" open onClose={() => undefined}>
        <p>content</p>
      </Sheet>,
    );
    expect(html).toContain('aria-modal="true"');
  });
  it("defaults modal to the backdrop prop", () => {
    const html = renderToStaticMarkup(
      <Sheet title="POI" open onClose={() => undefined} backdrop={false}>
        <p>content</p>
      </Sheet>,
    );
    expect(html).not.toContain("aria-modal");
  });
  it("keeps role dialog and omits aria-modal when modal is false", () => {
    const html = renderToStaticMarkup(
      <Sheet title="List" open onClose={() => undefined} modal={false} backdrop={false}>
        <p>content</p>
      </Sheet>,
    );
    expect(html).toContain('role="dialog"');
    expect(html).not.toContain("aria-modal");
  });
  it("allows an explicit modal choice independent of the backdrop", () => {
    const html = renderToStaticMarkup(
      <Sheet title="List" open onClose={() => undefined} modal={false}>
        <p>content</p>
      </Sheet>,
    );
    expect(html).not.toContain("aria-modal");
    expect(html).toContain("sheet-overlay");
  });
  it("gates the focus trap on modal", () => {
    expect(sheetSource).toContain("modal");
    expect(sheetSource).toMatch(/if \(modal\)/);
  });
});

describe("focus trap", () => {
  it("wraps Tab from the last element to the first", () => {
    expect(nextTrapIndex(3, 2, false)).toBe(0);
    expect(nextTrapIndex(3, 0, false)).toBe(1);
  });

  it("wraps Shift+Tab from the first element to the last", () => {
    expect(nextTrapIndex(3, 0, true)).toBe(2);
    expect(nextTrapIndex(3, 2, true)).toBe(1);
  });

  it("enters the trap when focus sits on the panel or outside", () => {
    expect(nextTrapIndex(3, -1, false)).toBe(0);
    expect(nextTrapIndex(3, -1, true)).toBe(2);
  });

  it("tolerates an empty panel", () => {
    expect(nextTrapIndex(0, -1, false)).toBe(-1);
  });

  it("excludes non-rendered focusables such as a display none close button", () => {
    const focusable = (options: {
      hidden?: boolean;
      ariaHidden?: string | null;
      rects?: number;
    }) => ({
      hasAttribute: (name: string) => name === "hidden" && options.hidden === true,
      getAttribute: (name: string) =>
        name === "aria-hidden" ? options.ariaHidden ?? null : null,
      getClientRects: () => ({ length: options.rects ?? 0 }),
    });

    expect(isRenderedTabbable(focusable({ rects: 1 }))).toBe(true);
    expect(isRenderedTabbable(focusable({ rects: 0 }))).toBe(false);
    expect(isRenderedTabbable(focusable({ hidden: true, rects: 1 }))).toBe(false);
    expect(isRenderedTabbable(focusable({ ariaHidden: "true", rects: 1 }))).toBe(false);
  });

  it("filters getTabbableElements through the rendered check", () => {
    const trapSource = readFileSync(new URL("./focusTrap.ts", import.meta.url), "utf8");
    expect(trapSource).toContain("isRenderedTabbable");
    expect(trapSource).toContain("getClientRects().length > 0");
  });

  it("wires initial focus, Tab cycling, and focus restore in Sheet", () => {
    expect(sheetSource).toContain("getTabbableElements");
    expect(sheetSource).toContain("nextTrapIndex");
    expect(sheetSource).toContain("previouslyFocused");
    expect(sheetSource).toContain("initialTarget.focus()");
    expect(sheetSource).toContain('document.addEventListener("keydown"');
    expect(sheetSource).toContain('event.key !== "Tab"');
    expect(sheetSource).toContain("previouslyFocused.focus()");
    expect(sheetSource).toContain("tabIndex={-1}");
  });
});
