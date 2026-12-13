import { describe, expect, it } from "vitest";
import { SOUTOK_LOGO_SVG } from "./soutokLogo";
import { SOUTOK_SPRING_SVG } from "./soutokSpring";

describe("brand assets", () => {
  it("do not contain insecure http references", () => {
    expect(SOUTOK_LOGO_SVG).not.toContain("http://");
    expect(SOUTOK_SPRING_SVG).not.toContain("http://");
  });
});
