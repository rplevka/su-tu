import { useState } from "react";
import type { I18nKey } from "@su-tu/shared";
import { login } from "../lib/api";
import { userMessage } from "../lib/errors";
import { useI18n } from "../i18n/LanguageContext";

type LoginFormProps = {
  onSuccess: () => void;
  titleKey?: I18nKey;
  hintKey?: I18nKey;
  className?: string;
};

export function LoginForm({
  onSuccess,
  titleKey = "auth.loginTitle",
  hintKey = "auth.loginHint",
  className = "profile-login",
}: LoginFormProps) {
  const { t } = useI18n();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handle = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    setLoading(true);
    try {
      await login(email, password);
      onSuccess();
      // Reload so every query re-evaluates after the token lands in storage.
      window.location.reload();
    } catch (e2) {
      setErr(userMessage(e2, t));
    } finally {
      setLoading(false);
    }
  };

  return (
    <form onSubmit={handle} className={className} data-testid="login-form">
      <h3>{t(titleKey)}</h3>
      <div className="profile-form__hint" data-testid="login-hint">
        {t(hintKey)}
      </div>
      <input
        type="email"
        placeholder={t("auth.email")}
        aria-label={t("auth.email")}
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        required
        autoComplete="email"
        className="input profile-input"
        data-testid="login-email"
        name="email"
      />
      <input
        type="password"
        placeholder={t("auth.password")}
        aria-label={t("auth.password")}
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        required
        autoComplete="current-password"
        className="input profile-input"
        data-testid="login-password"
        name="password"
      />
      <button type="submit" className="btn btn--primary" disabled={loading} data-testid="login-submit">
        {loading ? "..." : t("auth.login")}
      </button>
      {err && <div className="profile-error">{err}</div>}
    </form>
  );
}
