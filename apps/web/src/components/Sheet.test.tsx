import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { Sheet } from "./Sheet";
import { nextSheetDetent } from "./sheetState";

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
});
