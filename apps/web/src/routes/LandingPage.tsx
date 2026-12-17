import { Link } from "react-router-dom";
import { useI18n } from "../i18n/LanguageContext";
import { useAuthConfig } from "../hooks/useAuthConfig";
import { userMessage } from "../lib/errors";
import { registrationGate } from "../lib/registrationMode";
import { LoginForm } from "../components/LoginForm";
import { SOUTOK_LOGO_SVG } from "../assets/soutokLogo";

export function LandingPage() {
  const { t } = useI18n();
  const authConfigQ = useAuthConfig();
  const gate = registrationGate(authConfigQ);

  return (
    <div className="landing-page" data-testid="landing-page">
      <div className="landing-card">
        <div className="landing-brand" aria-hidden="true" dangerouslySetInnerHTML={{ __html: SOUTOK_LOGO_SVG }} />
        <h1 className="landing-title">su-tu</h1>
        <p className="landing-tagline">{t("app.tagline")}</p>
        <p className="landing-subtitle">{t("landing.subtitle")}</p>

        <LoginForm
          onSuccess={() => undefined}
          titleKey="landing.loginTitle"
          hintKey="landing.loginHint"
          className="landing-login"
        />

        {gate === "loading" && (
          <div className="landing-note" data-testid="landing-register-loading">
            {t("common.loading")}
          </div>
        )}
        {gate === "error" && (
          <div className="landing-note" data-testid="landing-register-error" role="alert">
            <p>{userMessage(authConfigQ.error, t, "register.configFailed")}</p>
            <button
              type="button"
              className="btn btn--ghost btn--small"
              onClick={() => void authConfigQ.refetch()}
            >
              {t("common.retry")}
            </button>
          </div>
        )}
        {gate === "invite" && (
          <p className="landing-note" data-testid="landing-invite-only">
            {t("auth.inviteOnly")}
          </p>
        )}
        {gate === "open" && (
          <Link to="/register" className="btn btn--secondary landing-register" data-testid="landing-register">
            {t("landing.createAccount")}
          </Link>
        )}

        <footer className="landing-footer">
          <Link to="/about">{t("nav.about")}</Link>
        </footer>
      </div>
    </div>
  );
}
