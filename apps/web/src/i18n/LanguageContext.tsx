import { createContext, useCallback, useContext, useMemo, useState } from "react";
import type { ReactNode } from "react";
import {
  LANG_STORAGE_KEY,
  resolveLocale,
  t as translate,
  type I18nKey,
  type Locale,
} from "@su-tu/shared";

function getInitialLocale(): Locale {
  try {
    const search =
      typeof window !== "undefined" ? window.location.search : "";
    const urlParam = new URLSearchParams(search).get("lang");
    const stored =
      typeof localStorage !== "undefined"
        ? localStorage.getItem(LANG_STORAGE_KEY)
        : null;
    const nav =
      typeof navigator !== "undefined" ? navigator.language : null;
    return resolveLocale({ urlParam, stored, navigatorLanguage: nav });
  } catch {
    return "cs";
  }
}

type I18nContextValue = {
  locale: Locale;
  setLocale: (l: Locale) => void;
  t: (key: I18nKey, params?: Record<string, string | number>) => string;
};

const I18nContext = createContext<I18nContextValue>({
  locale: "cs",
  setLocale: () => {},
  t: (key, params) => translate("cs", key, params),
});

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(getInitialLocale);

  const setLocale = useCallback((l: Locale) => {
    setLocaleState(l);
    try {
      localStorage.setItem(LANG_STORAGE_KEY, l);
    } catch {
      // ignore persist failure
    }
    try {
      const url = new URL(window.location.href);
      url.searchParams.set("lang", l);
      window.history.replaceState(null, "", url.toString());
    } catch {
      // ignore URL sync failure
    }
    try {
      document.documentElement.lang = l;
    } catch {
      // ignore
    }
  }, []);

  const value = useMemo<I18nContextValue>(
    () => ({ locale, setLocale, t: (key, params) => translate(locale, key, params) }),
    [locale, setLocale],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}

export function LanguageToggle() {
  const { locale, setLocale, t } = useI18n();
  return (
    <div
      className="lang-toggle"
      data-testid="lang-toggle"
      role="group"
      aria-label={t("app.language")}
    >
      <span className="lang-toggle__label">{t("app.language")}</span>
      <button
        type="button"
        data-testid="lang-cs"
        className={`chip chip--small ${locale === "cs" ? "chip--active" : ""}`}
        aria-pressed={locale === "cs"}
        onClick={() => setLocale("cs")}
      >
        CS
      </button>
      <button
        type="button"
        data-testid="lang-en"
        className={`chip chip--small ${locale === "en" ? "chip--active" : ""}`}
        aria-pressed={locale === "en"}
        onClick={() => setLocale("en")}
      >
        EN
      </button>
    </div>
  );
}
