import { describe, expect, it } from "vitest";
import { cs, detectLocale, en, resolveLocale, t } from "./i18n";

describe("shared i18n", () => {
  it("has parity between cs and en dictionaries", () => {
    const enKeys = Object.keys(en).sort();
    const csKeys = Object.keys(cs).sort();
    expect(csKeys).toEqual(enKeys);
    expect(enKeys.length).toBeGreaterThan(50);
  });

  it("translates core nav differently per locale", () => {
    expect(t("en", "nav.profile")).toBe("Profile");
    expect(t("cs", "nav.profile")).toBe("Profil");
    expect(t("en", "filter.soutok")).not.toBe(t("cs", "filter.soutok"));
  });

  it("interpolates params", () => {
    expect(t("en", "detail.movedTo", { id: 1, lat: 50.1, lon: 14.4 })).toContain("1");
    expect(t("cs", "detail.movedTo", { id: 1, lat: 50.1, lon: 14.4 })).toContain("1");
  });

  it("detects locale from navigator language with cs fallback", () => {
    expect(detectLocale("cs-CZ")).toBe("cs");
    expect(detectLocale("cs")).toBe("cs");
    expect(detectLocale("en-US")).toBe("en");
    expect(detectLocale("de-DE")).toBe("cs");
    expect(detectLocale(undefined)).toBe("cs");
  });

  it("resolves locale with url > stored > browser priority", () => {
    expect(
      resolveLocale({ urlParam: "en", stored: "cs", navigatorLanguage: "cs-CZ" }),
    ).toBe("en");
    expect(
      resolveLocale({ urlParam: null, stored: "en", navigatorLanguage: "cs-CZ" }),
    ).toBe("en");
    expect(
      resolveLocale({ urlParam: null, stored: null, navigatorLanguage: "en-US" }),
    ).toBe("en");
    expect(
      resolveLocale({ urlParam: null, stored: null, navigatorLanguage: "de-DE" }),
    ).toBe("cs");
    expect(resolveLocale({ urlParam: "xx", stored: null, navigatorLanguage: "en" })).toBe(
      "en",
    );
  });
});
