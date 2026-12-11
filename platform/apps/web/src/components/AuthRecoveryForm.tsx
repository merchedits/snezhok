import { useState, type FormEvent } from "react";
import { Check, Eye, EyeOff, KeyRound, Lock, UserRound } from "lucide-react";
import { api, RequestError } from "../lib/api.js";
import { useT } from "../lib/i18n.js";
import { Spinner } from "./ui.js";

export function AuthRecoveryForm({
  initialIdentifier,
  onSuccess,
  onCancel,
}: {
  initialIdentifier: string;
  onSuccess: (identifier: string) => void;
  onCancel: () => void;
}) {
  const t = useT();
  const [step, setStep] = useState<"request" | "confirm">("request");
  const [identifier, setIdentifier] = useState(initialIdentifier);
  const [delivery, setDelivery] = useState<"email" | "recovery">("recovery");
  const [hint, setHint] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [resending, setResending] = useState(false);
  const [resentNotice, setResentNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const mismatch = confirmPassword.length > 0 && newPassword !== confirmPassword;
  const passwordOk = newPassword.length >= 8;

  const submitRequest = async (event: FormEvent) => {
    event.preventDefault();
    if (identifier.trim().length < 3) {
      setError(t("Enter your username or email."));
      return;
    }
    setSubmitting(true);
    setError(null);
    setResentNotice(null);
    try {
      const res = await api.requestPasswordReset(identifier.trim());
      setDelivery(res.delivery);
      setHint(res.hint ?? null);
      setStep("confirm");
    } catch (err) {
      if (err instanceof RequestError && err.status === 429) setError(t("Too many attempts. Try again in a moment."));
      else setError(t("Could not start password reset. Check your connection and try again."));
    } finally {
      setSubmitting(false);
    }
  };

  const resendCode = async () => {
    if (resending || submitting) return;
    setResending(true);
    setError(null);
    setResentNotice(null);
    try {
      const res = await api.requestPasswordReset(identifier.trim());
      setDelivery(res.delivery);
      setHint(res.hint ?? null);
      setResentNotice(t("A new reset code was sent."));
    } catch (err) {
      if (err instanceof RequestError && err.status === 429) setError(t("Too many attempts. Try again in a moment."));
      else setError(t("Could not resend the code. Try again in a moment."));
    } finally {
      setResending(false);
    }
  };

  const submitConfirm = async (event: FormEvent) => {
    event.preventDefault();
    if (code.trim().length < 6) {
      setError(t("Enter your reset or recovery code."));
      return;
    }
    if (newPassword.length < 8) {
      setError(t("Password must be at least 8 characters."));
      return;
    }
    if (newPassword !== confirmPassword) {
      setError(t("Passwords do not match."));
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await api.confirmPasswordReset({ identifier: identifier.trim(), code: code.trim(), newPassword });
      onSuccess(identifier.trim());
    } catch (err) {
      if (err instanceof RequestError && err.status === 429) setError(t("Too many attempts. Try again in a moment."));
      else if (err instanceof RequestError && err.status === 400) setError(t("Invalid or expired reset code."));
      else setError(t("Could not reset your password. Check your connection and try again."));
    } finally {
      setSubmitting(false);
    }
  };

  if (step === "request") {
    return (
      <form className="auth-form" onSubmit={submitRequest} noValidate>
        <p className="auth-helper">
          {t("Enter your username or email to reset your password using an email code or backup recovery code.")}
        </p>
        <label>
          {t("Username or email")}
          <span className="field-with-icon">
            <UserRound aria-hidden="true" />
            <input
              autoFocus
              autoComplete="username"
              value={identifier}
              onChange={(event) => { setIdentifier(event.target.value); setError(null); }}
              maxLength={254}
            />
          </span>
        </label>
        {error && <p className="form-error" role="alert">{error}</p>}
        <button className="button button-primary auth-submit" disabled={submitting}>
          {submitting ? <Spinner label={t("Continuing…")} /> : t("Continue")}
        </button>
        <button type="button" className="text-button" onClick={onCancel}>{t("Back to sign in")}</button>
      </form>
    );
  }

  return (
    <form className="auth-form" onSubmit={submitConfirm} noValidate>
      <p className="auth-helper">
        {delivery === "email" && hint
          ? t("We sent a 6-digit code to {email}. Check your inbox (and spam folder) or use a backup recovery code.", { email: hint })
          : delivery === "email"
            ? t("If that account has an email on file, we sent a 6-digit reset code. You can also enter a backup recovery code.")
            : t("Email sending isn't set up on this server yet. Enter one of your saved backup recovery codes or a 6-digit code from an administrator.")}
      </p>
      {resentNotice && <p className="form-success" role="status"><Check size={16} aria-hidden="true" />{resentNotice}</p>}
      <label>
        {t("Reset or recovery code")}
        <span className="field-with-icon">
          <KeyRound aria-hidden="true" />
          <input
            autoFocus
            autoComplete="one-time-code"
            placeholder="123456 / ABCD-EFGH-JKLM"
            value={code}
            onChange={(event) => { setCode(event.target.value); setError(null); }}
            maxLength={32}
          />
        </span>
      </label>
      <div className="auth-field">
        <label htmlFor="reset-new-password">{t("New password")}</label>
        <div className="field-with-icon password-field">
          <Lock aria-hidden="true" />
          <input
            id="reset-new-password"
            type={showPassword ? "text" : "password"}
            autoComplete="new-password"
            value={newPassword}
            onChange={(event) => { setNewPassword(event.target.value); setError(null); }}
            maxLength={256}
          />
          <button type="button" className="password-toggle" aria-label={t(showPassword ? "Hide password" : "Show password")} onClick={() => setShowPassword((v) => !v)}>
            {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
          </button>
        </div>
        <small className={`field-hint ${passwordOk ? "is-ok" : ""}`}>
          {passwordOk ? t("Password length looks good.") : t("At least 8 characters.")}
        </small>
      </div>
      <div className="auth-field">
        <label htmlFor="reset-confirm-password">{t("Confirm new password")}</label>
        <div className={`field-with-icon password-field ${mismatch ? "is-invalid" : confirmPassword.length > 0 && !mismatch ? "is-valid" : ""}`}>
          <Lock aria-hidden="true" />
          <input
            id="reset-confirm-password"
            type={showPassword ? "text" : "password"}
            autoComplete="new-password"
            value={confirmPassword}
            onChange={(event) => { setConfirmPassword(event.target.value); setError(null); }}
            maxLength={256}
          />
        </div>
        {mismatch && <small className="field-error" role="alert">{t("Passwords do not match.")}</small>}
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
      <button className="button button-primary auth-submit" disabled={submitting || mismatch}>
        {submitting ? <Spinner label={t("Updating password…")} /> : t("Reset password")}
      </button>
      {delivery === "email" && (
        <button type="button" className="text-button" disabled={resending} onClick={() => void resendCode()}>
          {resending ? t("Sending…") : t("Resend code")}
        </button>
      )}
      <button type="button" className="text-button" onClick={() => { setStep("request"); setError(null); setResentNotice(null); }}>{t("Back")}</button>
    </form>
  );
}
