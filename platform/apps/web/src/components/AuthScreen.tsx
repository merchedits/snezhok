import { useLanguage, useT, type Language } from "../lib/i18n.js";
import { useEffect, useState, type FormEvent } from "react";
import { Check, Eye, EyeOff, Lock, Mail, Moon, Sun, UserRound } from "lucide-react";
import appIconUrl from "../assets/app-icon.svg";
import kittenWaveUrl from "../assets/stickers/wave.png";
import { useApp } from "../state/AppContext.js";
import { AuthRecoveryForm } from "./AuthRecoveryForm.js";
import { IconButton, Spinner } from "./ui.js";

export function AuthScreen({ theme = "system", onTheme, onLanguage }: {
  theme?: "light" | "dark" | "system";
  onTheme?: (theme: "light" | "dark") => void;
  onLanguage?: (language: Language) => void;
} = {}) {
  const t = useT();
  const language = useLanguage();
  const [systemDark, setSystemDark] = useState(() => Boolean(window.matchMedia?.("(prefers-color-scheme: dark)").matches));
  useEffect(() => {
    const media = window.matchMedia?.("(prefers-color-scheme: dark)");
    const change = (event: MediaQueryListEvent) => setSystemDark(event.matches);
    media?.addEventListener?.("change", change);
    return () => media?.removeEventListener?.("change", change);
  }, []);
  const dark = theme === "dark" || (theme === "system" && systemDark);
  const { login, register, authError, clearAuthError } = useApp("login", "register", "authError", "clearAuthError");
  const [mode, setMode] = useState<"login" | "register" | "reset">("login");
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const mismatch = mode === "register" && confirmPassword.length > 0 && password !== confirmPassword;
  const passwordOk = password.length >= 8;

  const switchMode = (next: "login" | "register" | "reset") => {
    setMode(next);
    setLocalError(null);
    setNotice(null);
    setConfirmPassword("");
    setShowPassword(false);
    clearAuthError();
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setLocalError(null);
    setNotice(null);
    const trimmedEmail = email.trim();
    const trimmedUsername = username.trim();
    if (mode === "register") {
      if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
        setLocalError(t("Enter a valid email address."));
        return;
      }
    }
    if (trimmedUsername.length < 3) {
      setLocalError(t("Username must be at least 3 characters."));
      return;
    }
    if (password.length < 8) {
      setLocalError(t("Password must be at least 8 characters."));
      return;
    }
    if (mode === "register" && password !== confirmPassword) {
      setLocalError(t("Passwords do not match."));
      return;
    }
    setSubmitting(true);
    try {
      if (mode === "login") await login({ username: trimmedUsername, password });
      else await register({ username: trimmedUsername, password, email: trimmedEmail });
    } catch {
      // Error is exposed by the shared auth state.
    } finally {
      setSubmitting(false);
    }
  };

  const activeError = localError || (authError ? t(authError) : null);

  return (
    <main className="auth-screen">
      <div className="auth-preferences">
        {onLanguage && <div className="segmented-tabs" role="group" aria-label={t("Language")}>
          <button type="button" lang="ru" aria-label="Русский" aria-pressed={language === "ru"} onClick={() => onLanguage("ru")}>RU</button>
          <button type="button" lang="en" aria-label="English" aria-pressed={language === "en"} onClick={() => onLanguage("en")}>EN</button>
        </div>}
        {onTheme && <IconButton label={t(dark ? "Use light theme" : "Use dark theme")} onClick={() => onTheme(dark ? "light" : "dark")}>{dark ? <Sun /> : <Moon />}</IconButton>}
      </div>
      <div className="auth-card">
        <header className="auth-hero">
          <div className="auth-hero-copy">
            <img className="brand-mark" src={appIconUrl} alt="" width={44} height={44} />
            <h1 className="brand-wordmark" lang="ru">Снежок</h1>
            <p>{mode === "login" ? t("Sign in to continue.") : mode === "register" ? t("Create your account.") : t("Reset your password.")}</p>
          </div>
          <img className="auth-hero-art" src={kittenWaveUrl} alt="" width={120} height={120} />
        </header>

        {mode === "reset" ? (
          <AuthRecoveryForm
            initialIdentifier={username}
            onSuccess={(ident) => {
              setUsername(ident);
              setPassword("");
              switchMode("login");
              setNotice(t("Password updated. Sign in with your new password."));
            }}
            onCancel={() => switchMode("login")}
          />
        ) : (
          <form className="auth-form" onSubmit={submit} noValidate>
            {notice && <p className="form-success" role="status"><Check size={16} aria-hidden="true" />{notice}</p>}
            {mode === "register" && (
              <label>{t("Email")}<span className="field-with-icon"><Mail aria-hidden="true" /><input type="email" autoComplete="email" value={email} onChange={(event) => { setEmail(event.target.value); setLocalError(null); clearAuthError(); }} required maxLength={254} /></span>
              </label>
            )}
            <label>{t("Username")}<span className="field-with-icon"><UserRound aria-hidden="true" /><input autoComplete="username" value={username} onChange={(event) => { setUsername(event.target.value); setLocalError(null); clearAuthError(); }} required minLength={3} maxLength={32} /></span>
            </label>
            <div className="auth-field">
              <div className="auth-label-row">
                <label htmlFor="auth-password">{t("Password")}</label>
                {mode === "login" && (
                  <button type="button" className="text-button auth-forgot-link" onClick={() => switchMode("reset")}>
                    {t("Forgot password?")}
                  </button>
                )}
              </div>
              <div className="field-with-icon password-field">
                <Lock aria-hidden="true" />
                <input
                  id="auth-password"
                  type={showPassword ? "text" : "password"}
                  autoComplete={mode === "login" ? "current-password" : "new-password"}
                  value={password}
                  onChange={(event) => { setPassword(event.target.value); setLocalError(null); clearAuthError(); }}
                  required
                  minLength={8}
                  maxLength={256}
                />
                <button type="button" className="password-toggle" aria-label={t(showPassword ? "Hide password" : "Show password")} onClick={() => setShowPassword((v) => !v)}>
                  {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
              {mode === "register" && (
                <small className={`field-hint ${passwordOk ? "is-ok" : ""}`}>
                  {passwordOk ? t("Password length looks good.") : t("At least 8 characters.")}
                </small>
              )}
            </div>
            {mode === "register" && (
              <div className="auth-field">
                <label htmlFor="auth-confirm-password">{t("Confirm password")}</label>
                <div className={`field-with-icon password-field ${mismatch ? "is-invalid" : confirmPassword.length > 0 && !mismatch ? "is-valid" : ""}`}>
                  <Lock aria-hidden="true" />
                  <input
                    id="auth-confirm-password"
                    type={showPassword ? "text" : "password"}
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(event) => { setConfirmPassword(event.target.value); setLocalError(null); }}
                    required
                    minLength={8}
                    maxLength={256}
                  />
                </div>
                {mismatch && <small className="field-error" role="alert">{t("Passwords do not match.")}</small>}
              </div>
            )}

            {activeError && <p className="form-error" role="alert">{activeError}</p>}
            <button className="button button-primary auth-submit" disabled={submitting || mismatch}>
              {submitting ? <Spinner label={t("Signing in")} /> : mode === "login" ? t("Sign in") : t("Create account")}
            </button>
            <button type="button" className="text-button" onClick={() => switchMode(mode === "login" ? "register" : "login")}>
              {mode === "login" ? t("Create account") : t("Back to sign in")}
            </button>
          </form>
        )}
      </div>
    </main>
  );
}
