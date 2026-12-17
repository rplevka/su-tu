import type { I18nKey } from "@su-tu/shared";

export type ApiProblem = {
  code: string;
  title: string;
  detail: string;
  request_id?: string | null;
};

/**
 * Error thrown for a non-OK API response. The technical message stays on
 * `message` for logs and diagnostics; UI code renders `userMessage` instead.
 */
export class ApiError extends Error {
  status: number;
  code: string;
  title: string;
  detail: string;
  requestId: string | null;

  constructor(status: number, problem: ApiProblem, message?: string) {
    super(message ?? (problem.detail || problem.title || `Request failed ${status}`));
    this.name = "ApiError";
    this.status = status;
    this.code = problem.code;
    this.title = problem.title;
    this.detail = problem.detail;
    this.requestId = problem.request_id ?? null;
  }
}

export type ErrorTranslator = (key: I18nKey, params?: Record<string, string | number>) => string;

/** Validation error that already carries the localized message key for the UI. */
export class UserError extends Error {
  key: I18nKey;
  params?: Record<string, string | number>;

  constructor(key: I18nKey, params?: Record<string, string | number>) {
    super(key);
    this.name = "UserError";
    this.key = key;
    this.params = params;
  }
}

const CODE_KEYS: Record<string, I18nKey> = {
  INVALID_CREDENTIALS: "error.invalidCredentials",
  EMAIL_TAKEN: "error.emailTaken",
  INVITE_REQUIRED: "error.inviteRequired",
  INVALID_INVITATION: "error.invalidInvitation",
  INVITATION_USED: "error.invitationUsed",
  INVITATION_REVOKED: "error.invitationRevoked",
  INVITATION_EXPIRED: "error.invitationExpired",
  INVITATION_EMAIL_MISMATCH: "error.invitationEmailMismatch",
  UNAUTHORIZED: "error.sessionExpired",
  INVALID_TOKEN: "error.sessionExpired",
  FORBIDDEN: "error.forbidden",
  NOT_FOUND: "error.notFound",
  CONFLICT: "error.conflict",
  GONE: "error.gone",
  VALIDATION_ERROR: "error.validation",
  RATE_LIMITED: "error.rateLimited",
  SERVER_ERROR: "error.server",
  NETWORK_ERROR: "error.network",
};

const GEO_ERROR_KEYS: Record<number, I18nKey> = {
  1: "geo.permissionDenied",
  2: "geo.unavailable",
  3: "geo.timeout",
};

/** Map a browser GeolocationPositionError code to a localized message key. */
export function geoErrorKey(code: number): I18nKey {
  return GEO_ERROR_KEYS[code] ?? "geo.failed";
}

const VISIT_ERROR_KEYS: Record<string, I18nKey> = {
  TOO_FAR: "detail.errorTooFar",
  BAD_ACCURACY: "detail.errorBadAccuracy",
  STALE_FIX: "detail.errorStaleFix",
  MOCK_LOCATION: "detail.errorMockLocation",
  TOO_FAST: "detail.errorTooFast",
};

/** Map a visit validation error code to a localized message key. */
export function visitErrorMessageKey(code: string): I18nKey {
  return VISIT_ERROR_KEYS[code] ?? "detail.collectFailed";
}

/** Map an API or network error to a short localized message safe for the UI. */
export function userMessage(
  error: unknown,
  t: ErrorTranslator,
  fallbackKey: I18nKey = "error.generic"
): string {
  if (error instanceof UserError) return t(error.key, error.params);
  if (error instanceof ApiError) {
    const byCode = CODE_KEYS[error.code];
    if (byCode) return t(byCode);
    if (error.status === 401) return t("error.sessionExpired");
    if (error.status === 403) return t("error.forbidden");
    if (error.status === 404) return t("error.notFound");
    if (error.status === 409) return t("error.conflict");
    if (error.status === 410) return t("error.gone");
    if (error.status === 422) return t("error.validation");
    if (error.status === 429) return t("error.rateLimited");
    if (error.status >= 500) return t("error.server");
    return t(fallbackKey);
  }
  if (error instanceof TypeError) return t("error.network");
  if (
    error instanceof Error &&
    /failed to fetch|networkerror|network request failed|load failed/i.test(error.message)
  ) {
    return t("error.network");
  }
  return t(fallbackKey);
}
