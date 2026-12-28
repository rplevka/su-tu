import { describe, expect, it } from "vitest";
import {
  MAX_VISIT_PHOTOS,
  VISIT_PHOTO_MAX_EDGE,
  dataUrlToBase64,
  fitVisitPhotoDimensions,
} from "./visitPhotos";

describe("visit photo helpers", () => {
  it("caps photos to 5 and 1024 px long edge", () => {
    expect(MAX_VISIT_PHOTOS).toBe(5);
    expect(VISIT_PHOTO_MAX_EDGE).toBe(1024);
    expect(fitVisitPhotoDimensions(2048, 1536)).toEqual({ width: 1024, height: 768 });
    expect(fitVisitPhotoDimensions(1200, 2400)).toEqual({ width: 512, height: 1024 });
    expect(fitVisitPhotoDimensions(500, 300)).toEqual({ width: 500, height: 300 });
  });

  it("strips the data URL prefix", () => {
    expect(dataUrlToBase64("data:image/jpeg;base64,abc123")).toBe("abc123");
    expect(() => dataUrlToBase64("not-a-data-url")).toThrow();
  });
});
