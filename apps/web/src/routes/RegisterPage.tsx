import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import type { I18nKey } from "@su-tu/shared";
import { register, validateInvitation, type InvitationValidation } from "../lib/api";
import { registrationGate } from "../lib/registrationMode";
import { useAuthConfig } from "../hooks/useAuthConfig";
import { LanguageToggle, useI18n } from "../i18n/LanguageContext";

/**
 * Read the invite token from a location hash written as `#invite=<token>`.
 * The token never travels in the query string, so it stays out of server
 * access logs and referrer headers. Returns null when the fragment carries
 * no usable token.
 */
export function parseInviteToken(hash: string | null | undefined): string | null {
  if (!hash) return null;
  const raw = hash.startsWith("#") ? hash.slice(1) : hash;
  if (raw === "") return null;
  let params: URLSearchParams;
  try {
    params = new URLSearchParams(raw);
  } catch {
    return null;
  }
  const token = params.get("invite")?.trim() ?? "";
  return token === "" ? null : token;
}

export type InviteReadState = {
  token: string | null;
  read: boolean;
};

export const EMPTY_INVITE_READ: InviteReadState = { token: null, read: false };

/**
 * Normalize a manually pasted invite code. Accepts a bare code, a code with
 * surrounding whitespace, or a copied invitation link, and returns null when
 * nothing usable is left.
 */
export function normalizeManualInviteCode(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed === "") return null;
  if (trimmed.includes("invite=")) {
    const fromLink = parseInviteToken(trimmed.includes("#") ? trimmed.slice(trimmed.indexOf("#")) : trimmed);
    return fromLink ?? null;
  }
  return trimmed;
}

/**
 * Read the invite fragment at most once per mount.
 *
 * React StrictMode runs mount effects twice. The first run reads the token and
 * clears the fragment, so the second run sees an empty hash. Returning the
 * previous state keeps the token from being dropped to null.
 */
export function readInviteFragmentOnce(
  hash: string | null | undefined,
  previous: InviteReadState,
): InviteReadState {
  if (previous.read) return previous;
  return { token: parseInviteToken(hash), read: true };
}

/**
 * Drop the invite fragment right after reading it so a copied or reloaded
 * URL cannot replay the token. Keeps the query string (for example ?lang=en).
 */
export function clearInviteFragment(): void {
  try {
    const { pathname, search } = window.location;
    window.history.replaceState(null, "", `${pathname}${search}`);
  } catch {
    // ignore history failures - the fragment stays but the token is consumed
  }
}

const REASON_KEYS: Record<string, I18nKey> = {
  invalid: "register.reasonInvalid",
  used: "register.reasonUsed",
  revoked: "register.reasonRevoked",
  expired: "register.reasonExpired",
};

type InviteCodeFormProps = {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  disabled?: boolean;
};

/**
 * Manual invite code entry. The fragment is the normal path, but a copied
 * code must still work when the fragment is gone: after a transient
 * validation failure the token stays in memory only.
 */
function InviteCodeForm({ value, onChange, onSubmit, disabled }: InviteCodeFormProps) {
  const { t } = useI18n();
  const ready = normalizeManualInviteCode(value) !== null;
  return (
    <form
      className="invite-code-form"
      data-testid="invite-code-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!ready) return;
        onSubmit();
      }}
    >
      <label className="hint--muted" htmlFor="invite-code">
        {t("auth.inviteCodeHint")}
      </label>
      <input
        id="invite-code"
        name="invite_code"
        type="text"
        autoComplete="off"
        className="profile-input"
        placeholder={t("auth.inviteCode")}
        aria-label={t("auth.inviteCode")}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        data-testid="invite-code-input"
      />
      <button
        type="submit"
        className="btn btn--secondary"
        disabled={disabled || !ready}
        data-testid="invite-code-submit"
      >
        {t("register.inviteCodeSubmit")}
      </button>
    </form>
  );
}

type RegisterFormProps = {
  token?: string;
  boundEmail?: string | null;
  onSuccess: () => void;
};

function RegisterForm({ token, boundEmail, onSuccess }: RegisterFormProps) {
  const { t } = useI18n();
  const [email, setEmail] = useState(boundEmail ?? "");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handle = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    setLoading(true);
    try {
      // Posts the invite token with the account so the API can consume it in
      // the same transaction that creates the user (§12).
      await register(email, password, displayName, token);
      onSuccess();
    } catch (e2) {
      // Inline form error without navigation - a used, revoked or expired
      // invitation (410), an invite-only refusal (403) and validation
      // failures (422) all stay on the form.
      setErr((e2 as Error).message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <form onSubmit={handle} className="profile-register" data-testid="register-form">
      <h2>{t("auth.registerTitle")}</h2>
      <div data-testid="register-hint">{t("auth.registerHint")}</div>
      {boundEmail && (
        <div className="hint--muted" data-testid="invite-email-locked">
          {t("auth.inviteEmailLocked", { email: boundEmail })}
        </div>
      )}
      <input
        type="email"
        placeholder={t("auth.email")}
        aria-label={t("auth.email")}
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        required
        readOnly={Boolean(boundEmail)}
        className="profile-input"
        data-testid="register-email"
        name="email"
      />
      <input
        type="password"
        placeholder={t("auth.password")}
        aria-label={t("auth.password")}
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        required
        minLength={8}
        className="profile-input"
        data-testid="register-password"
        name="password"
      />
      <input
        type="text"
        placeholder={t("auth.displayName")}
        aria-label="display-name"
        value={displayName}
        onChange={(e) => setDisplayName(e.target.value)}
        required
        className="profile-input"
        data-testid="register-displayname"
        name="display_name"
      />
      <button
        type="submit"
        className="btn btn--secondary"
        disabled={loading}
        data-testid="register-submit"
      >
        {loading ? t("auth.registering") : t("auth.register")}
      </button>
      {err && (
        <div className="profile-error" data-testid="register-error">
          {err}
        </div>
      )}
    </form>
  );
}

export function RegisterPage() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const configQ = useAuthConfig();
  // Parse in a lazy initializer so the first render already knows the token.
  const [invite, setInvite] = useState<InviteReadState>(() =>
    readInviteFragmentOnce(typeof window !== "undefined" ? window.location.hash : null, EMPTY_INVITE_READ),
  );
  // StrictMode mounts effects twice; the ref keeps the fragment clear to one run.
  const clearedRef = useRef(false);
  const [validation, setValidation] = useState<InvitationValidation | null>(null);
  const [validating, setValidating] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  // Bumped by "Try again" so the effect re-runs for an unchanged in-memory
  // token. Without it the token is unreachable after a transient failure.
  const [validationRun, setValidationRun] = useState(0);
  const [manualCode, setManualCode] = useState("");
  const [done, setDone] = useState(false);
  const token = done ? null : invite.token;
  const tokenRead = invite.read;

  useEffect(() => {
    // Safe on a re-run: readInviteFragmentOnce keeps the first result.
    setInvite((prev) => readInviteFragmentOnce(window.location.hash, prev));
  }, []);

  // Clear the fragment once, right after the first read, so a copied or
  // reloaded URL cannot replay the token.
  useEffect(() => {
    if (clearedRef.current) return;
    clearedRef.current = true;
    if (invite.token) clearInviteFragment();
  }, [invite.token]);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    setValidating(true);
    setValidationError(null);
    validateInvitation(token)
      .then((result) => {
        if (!cancelled) setValidation(result);
      })
      .catch((e) => {
        if (!cancelled) setValidationError((e as Error).message);
      })
      .finally(() => {
        if (!cancelled) setValidating(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token, validationRun]);

  const gate = registrationGate(configQ);
  const invalidReason = validation && !validation.valid ? String(validation.reason ?? "invalid") : "";
  const reasonKey: I18nKey = useMemo(
    () => REASON_KEYS[invalidReason] ?? "register.reasonInvalid",
    [invalidReason],
  );

  const handleDone = () => {
    // A spent token must not be submitted twice: the success screen replaces
    // the form and done hides the invite branches.
    setDone(true);
    setValidation(null);
  };

  const submitManualCode = () => {
    const next = normalizeManualInviteCode(manualCode);
    if (!next) return;
    setManualCode(next);
    setValidation(null);
    setValidationError(null);
    setInvite({ token: next, read: true });
    setValidationRun((run) => run + 1);
  };

  const retryValidation = () => {
    setValidationError(null);
    setValidationRun((run) => run + 1);
  };

  return (
    <div className="register-page" data-testid="register-page">
      <div className="register-card">
        <header className="profile-header">
          <h1>{t("register.title")}</h1>
          <Link to="/" className="btn btn--ghost btn--small">
            {t("register.backHome")}
          </Link>
          <LanguageToggle />
        </header>
        <p className="hint--muted">{t("register.subtitle")}</p>

        {done && (
          <div data-testid="invite-success" role="status" className="profile-success">
            <p>{t("register.success")}</p>
            <button
              type="button"
              className="btn btn--primary"
              data-testid="invite-go-profile"
              onClick={() => navigate("/profile")}
            >
              {t("register.goToProfile")}
            </button>
          </div>
        )}

        {!done && !tokenRead && <div data-testid="invite-loading">{t("register.loading")}</div>}

        {!done && tokenRead && token && validating && (
          <div data-testid="invite-loading">{t("register.loading")}</div>
        )}

        {!done && tokenRead && token && !validating && validationError && (
          <div data-testid="invite-error">
            <div role="alert" className="profile-error">
              {t("register.checkFailed", { message: validationError })}
            </div>
            <button
              type="button"
              className="btn btn--ghost btn--small"
              data-testid="invite-retry"
              onClick={retryValidation}
            >
              {t("common.retry")}
            </button>
            <InviteCodeForm value={manualCode} onChange={setManualCode} onSubmit={submitManualCode} />
          </div>
        )}

        {!done && tokenRead && token && !validating && validation && !validation.valid && (
          <div data-testid="invite-invalid" role="alert" className="profile-error">
            <h2>{t("register.invalidTitle")}</h2>
            <p>{t(reasonKey)}</p>
            <Link to="/" className="btn btn--ghost btn--small">
              {t("register.backHome")}
            </Link>
          </div>
        )}

        {!done &&
          tokenRead &&
          token &&
          !validating &&
          validation?.valid &&
          (validation.expires_at ? (
            <div className="hint--muted" data-testid="invite-expiry">
              {t("auth.inviteExpires", {
                date: new Date(String(validation.expires_at)).toLocaleDateString(),
              })}
            </div>
          ) : null)}

        {!done && tokenRead && token && !validating && validation?.valid && (
          <RegisterForm
            token={token}
            boundEmail={validation.email ?? null}
            onSuccess={handleDone}
          />
        )}

        {!done && tokenRead && !token && (
          <>
            {gate === "loading" && (
              <div data-testid="config-loading">{t("common.loading")}</div>
            )}
            {gate === "error" && (
              <div data-testid="config-error" role="alert" className="profile-error">
                <p>{t("register.configFailed")}</p>
                <button
                  type="button"
                  className="btn btn--ghost btn--small"
                  onClick={() => void configQ.refetch()}
                >
                  {t("common.retry")}
                </button>
              </div>
            )}
            {gate === "invite" && (
              <div data-testid="invite-required" className="profile-error">
                <h2>{t("register.invalidTitle")}</h2>
                <p>{t("auth.inviteRequired")}</p>
                <InviteCodeForm value={manualCode} onChange={setManualCode} onSubmit={submitManualCode} />
              </div>
            )}
            {gate === "open" && (
              <>
                <div className="hint--muted" data-testid="open-registration-hint">
                  {t("auth.openHint")}
                </div>
                <RegisterForm onSuccess={handleDone} />
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}
