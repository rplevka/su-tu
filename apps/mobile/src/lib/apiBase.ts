/**
 * Public production and explicit-development API/web origins.
 *
 * Production defaults to the public domain. LAN API access is opt-in for
 * development via EXPO_PUBLIC_USE_LAN_API=true; explicit EXPO_PUBLIC_API_URL
 * overrides both for any custom local/remote backend.
 */

export const PUBLIC_API_BASE = "https://su-tu.plevka.cz/api/v1";
export const PUBLIC_WEB_ORIGIN = "https://su-tu.plevka.cz";
export const DEV_LAN_API_BASE = "https://su-tu.lan.plevka.cz/api/v1";
export const DEV_LAN_WEB_ORIGIN = "https://su-tu.lan.plevka.cz";

export function isLanApiEnabled(raw: string | undefined): boolean {
  return raw === "true";
}

export function resolveApiBase(
  envUrl: string | undefined,
  useLanApi: boolean,
): string {
  const trimmed = typeof envUrl === "string" ? envUrl.trim() : "";
  if (trimmed.length > 0) {
    return trimmed.replace(/\/+$/, "");
  }
  return useLanApi ? DEV_LAN_API_BASE : PUBLIC_API_BASE;
}

export function getApiBase(): string {
  const envUrl =
    typeof process !== "undefined" ? process.env.EXPO_PUBLIC_API_URL : undefined;
  const useLan =
    typeof process !== "undefined" ? process.env.EXPO_PUBLIC_USE_LAN_API : undefined;
  return resolveApiBase(envUrl, isLanApiEnabled(useLan));
}

export function webOriginFromApiBase(apiBase: string): string {
  try {
    const parsed = new URL(apiBase);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return PUBLIC_WEB_ORIGIN;
    }
    const path = parsed.pathname.replace(/\/api\/v1\/?$/, "").replace(/\/$/, "");
    return `${parsed.origin}${path}`;
  } catch {
    return PUBLIC_WEB_ORIGIN;
  }
}

export function getWebBase(): string {
  return webOriginFromApiBase(getApiBase());
}
