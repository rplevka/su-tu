import { describe, expect, it, afterEach, vi } from "vitest";
import { t as translate, type I18nKey } from "@su-tu/shared";
import { ApiError, UserError, geoErrorKey, userMessage, visitErrorMessageKey } from "./errors";
import { fetchAuthConfig, login } from "./api";

afterEach(() => {
  vi.unstubAllGlobals();
});

const en = (key: I18nKey, params?: Record<string, string | number>) => translate("en", key, params);
const cs = (key: I18nKey, params?: Record<string, string | number>) => translate("cs", key, params);

function apiError(status: number, code: string, detail = "technical detail") {
  return new ApiError(status, { code, title: "Error", detail }, "technical message");
}

describe("friendly web error messages", () => {
  it("maps invalid login credentials to a friendly message", () => {
    expect(userMessage(apiError(401, "INVALID_CREDENTIALS"), en)).toBe(
      "Incorrect email or password."
    );
  });

  it("maps duplicate email to a friendly message", () => {
    expect(userMessage(apiError(409, "EMAIL_TAKEN"), en)).toContain("already exists");
  });

  it("maps invitation failures to friendly messages", () => {
    expect(userMessage(apiError(410, "INVITATION_USED"), en)).toContain("already used");
    expect(userMessage(apiError(403, "INVITATION_EMAIL_MISMATCH"), en)).toContain(
      "different email"
    );
    expect(userMessage(apiError(403, "INVITE_REQUIRED"), en)).toContain("invitation");
  });

  it("maps HTTP status families without exposing technical details", () => {
    expect(userMessage(apiError(401, "UNAUTHORIZED"), en)).toContain("session");
    expect(userMessage(apiError(403, "FORBIDDEN"), en)).toContain("permission");
    expect(userMessage(apiError(404, "NOT_FOUND"), en)).toContain("could not find");
    expect(userMessage(apiError(422, "VALIDATION_ERROR"), en)).toContain("Check");
    expect(userMessage(apiError(429, "RATE_LIMITED"), en)).toContain("Too many");
    expect(userMessage(apiError(500, "SERVER_ERROR"), en)).toContain("our side");
  });

  it("never leaks the technical message of an unknown error", () => {
    const msg = userMessage(new Error("GET /admin/staging failed 500: stack trace"), en);
    expect(msg).toBe(en("error.generic"));
    expect(msg).not.toContain("GET /");
    expect(msg).not.toContain("stack trace");
  });

  it("maps network failures to a connection hint", () => {
    const msg = userMessage(new TypeError("Failed to fetch"), en);
    expect(msg).toContain("connection");
  });

  it("supports the Czech locale", () => {
    const msg = userMessage(apiError(500, "SERVER_ERROR"), cs);
    expect(msg).toBe(cs("error.server"));
    expect(msg).not.toContain("Error");
  });

  it("maps explicit user errors by i18n key", () => {
    expect(userMessage(new UserError("error.invalidPoiId"), en)).toBe("Enter a numeric POI id.");
    expect(
      userMessage(new UserError("error.invalidNumber", { field: "base_points" }), en)
    ).toContain("base_points");
  });

  it("maps geo errors to friendly keys", () => {
    expect(geoErrorKey(1)).toBe("geo.permissionDenied");
    expect(geoErrorKey(2)).toBe("geo.unavailable");
    expect(geoErrorKey(3)).toBe("geo.timeout");
    expect(geoErrorKey(0)).toBe("geo.failed");
  });

  it("maps visit validation codes to localized friendly messages", () => {
    expect(visitErrorMessageKey("TOO_FAR")).toBe("detail.errorTooFar");
    expect(visitErrorMessageKey("BAD_ACCURACY")).toBe("detail.errorBadAccuracy");
    expect(visitErrorMessageKey("STALE_FIX")).toBe("detail.errorStaleFix");
    expect(visitErrorMessageKey("MOCK_LOCATION")).toBe("detail.errorMockLocation");
    expect(visitErrorMessageKey("TOO_FAST")).toBe("detail.errorTooFast");
    expect(visitErrorMessageKey("UNKNOWN")).toBe("detail.collectFailed");
  });

  it("keeps the technical message on ApiError for diagnostics", () => {
    const err = apiError(403, "FORBIDDEN");
    expect(err.message).toBe("technical message");
    expect(err.status).toBe(403);
    expect(err.code).toBe("FORBIDDEN");
    expect(err.detail).toBe("technical detail");
  });

  it("turns API problem responses into ApiError with code and status", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              code: "NOT_FOUND",
              title: "Not Found",
              detail: "Category 'x' not found",
            }),
            { status: 404 }
          )
      )
    );
    let caught: unknown = null;
    try {
      await fetchAuthConfig();
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(ApiError);
    const err = caught as ApiError;
    expect(err.status).toBe(404);
    expect(err.code).toBe("NOT_FOUND");
    expect(err.detail).toContain("not found");
    expect(userMessage(err, en)).toBe(en("error.notFound"));
  });

  it("parses login error code so the UI shows wrong credentials", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              code: "INVALID_CREDENTIALS",
              title: "Unauthorized",
              detail: "Invalid email or password",
            }),
            { status: 401 }
          )
      )
    );
    let caught: unknown = null;
    try {
      await login("user@example.com", "wrongpass");
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(ApiError);
    expect(userMessage(caught, en)).toBe("Incorrect email or password.");
  });
});
