import { cs } from "./cs";
import { en } from "./en";

export { cs, en };
export type Locale = "cs" | "en";
export type I18nKey = keyof typeof en;
export type I18nDict = Record<I18nKey, string>;

export const LANG_STORAGE_KEY = "su-tu-lang";
export const DEFAULT_LOCALE: Locale = "cs";

export function isLocale(value: unknown): value is Locale {
  return value === "cs" || value === "en";
}

function normalizeLang(value: string): Locale | null {
  const v = value.trim().toLowerCase();
  if (v.startsWith("cs")) return "cs";
  if (v.startsWith("en")) return "en";
  return null;
}

/** Detect locale from a navigator language string. Falls back to cs. */
export function detectLocale(navigatorLanguage?: string | null): Locale {
  if (!navigatorLanguage) return DEFAULT_LOCALE;
  return normalizeLang(navigatorLanguage) ?? DEFAULT_LOCALE;
}

/** Resolve locale with priority: url param > stored > browser > cs default. */
export function resolveLocale(opts: {
  urlParam?: string | null;
  stored?: string | null;
  navigatorLanguage?: string | null;
}): Locale {
  if (opts.urlParam && normalizeLang(opts.urlParam)) {
    return normalizeLang(opts.urlParam) as Locale;
  }
  if (opts.stored && isLocale(opts.stored)) return opts.stored;
  if (opts.stored && normalizeLang(opts.stored)) {
    return normalizeLang(opts.stored) as Locale;
  }
  return detectLocale(opts.navigatorLanguage ?? null);
}

export function getDict(locale: Locale): I18nDict {
  return locale === "cs" ? cs : en;
}

/** Translate a key with optional {var} interpolation. Falls back to en then key. */
export function t(
  locale: Locale,
  key: I18nKey,
  params?: Record<string, string | number>,
): string {
  const dict = getDict(locale);
  let template: string = dict[key] ?? en[key] ?? String(key);
  if (!params) return template;
  for (const [k, v] of Object.entries(params)) {
    template = template.replaceAll(`{${k}}`, String(v));
  }
  return template;
}
