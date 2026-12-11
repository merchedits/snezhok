import { useState, type FormEvent } from "react";
import { Check, Copy, Download, Eye, EyeOff, KeyRound, ShieldCheck } from "lucide-react";
import { api } from "../lib/api.js";
import { errorCopy, useT } from "../lib/i18n.js";
import { useApp } from "../state/AppContext.js";

export function AccountSecuritySection() {
  const t = useT();
  const app = useApp("announce");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPasswords, setShowPasswords] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [changing, setChanging] = useState(false);

  const [recoveryPassword, setRecoveryPassword] = useState("");
  const [showRecoveryPassword, setShowRecoveryPassword] = useState(false);
  const [recoveryError, setRecoveryError] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [copied, setCopied] = useState(false);

  const mismatch = confirmPassword.length > 0 && newPassword !== confirmPassword;

  const submitPassword = async (event: FormEvent) => {
    event.preventDefault();
    setPasswordError(null);
    if (newPassword !== confirmPassword) {
      setPasswordError(t("Passwords do not match."));
      return;
    }
    setChanging(true);
    try {
      await api.changePassword({ currentPassword, newPassword });
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      app.announce(t("Password updated. Other devices were signed out."));
    } catch (error) {
      const msg = t(errorCopy(error, "Could not update password."));
      setPasswordError(msg);
      app.announce(msg);
    } finally {
      setChanging(false);
    }
  };

  const generateCodes = async (event: FormEvent) => {
    event.preventDefault();
    setRecoveryError(null);
    setGenerating(true);
    try {
      const res = await api.regenerateRecoveryCodes(recoveryPassword);
      setCodes(res.codes);
      setRecoveryPassword("");
      app.announce(t("Backup recovery codes generated. Save them in a safe place."));
    } catch (error) {
      const msg = t(errorCopy(error, "Could not generate recovery codes."));
      setRecoveryError(msg);
      app.announce(msg);
    } finally {
      setGenerating(false);
    }
  };

  const copyCodes = () => {
    if (!codes?.length) return;
    void navigator.clipboard?.writeText(codes.join("\n")).then(() => {
      setCopied(true);
      app.announce(t("Recovery codes copied."));
      window.setTimeout(() => setCopied(false), 2000);
    }).catch(() => undefined);
  };

  const downloadCodes = () => {
    if (!codes?.length) return;
    const blob = new Blob([`Snezhok Backup Recovery Codes\n\n${codes.join("\n")}\n`], { type: "text/plain;charset=utf-8" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = "snezhok-recovery-codes.txt";
    link.click();
    URL.revokeObjectURL(link.href);
  };

  return (
    <>
      <section className="settings-group">
        <h2>{t("Password")}</h2>
        <form className="settings-form" onSubmit={submitPassword}>
          <div className="auth-field">
            <label htmlFor="sec-current-pw">{t("Current password")}</label>
            <div className="field-with-icon password-field">
              <input id="sec-current-pw" type={showPasswords ? "text" : "password"} autoComplete="current-password" value={currentPassword} onChange={(e) => { setCurrentPassword(e.target.value); setPasswordError(null); }} required />
              <button type="button" className="password-toggle" aria-label={t(showPasswords ? "Hide password" : "Show password")} onClick={() => setShowPasswords((v) => !v)}>
                {showPasswords ? <EyeOff size={17} /> : <Eye size={17} />}
              </button>
            </div>
          </div>
          <label>{t("New password")}<input type={showPasswords ? "text" : "password"} autoComplete="new-password" value={newPassword} onChange={(e) => { setNewPassword(e.target.value); setPasswordError(null); }} required minLength={8} maxLength={256} /></label>
          <label>
            {t("Confirm new password")}
            <input type={showPasswords ? "text" : "password"} autoComplete="new-password" value={confirmPassword} onChange={(e) => { setConfirmPassword(e.target.value); setPasswordError(null); }} required minLength={8} maxLength={256} />
            {mismatch && <small className="field-error" role="alert">{t("Passwords do not match.")}</small>}
          </label>
          {passwordError && <p className="form-error" role="alert">{passwordError}</p>}
          <button className="button button-secondary" disabled={changing || mismatch}>
            <ShieldCheck size={16} /> {changing ? t("Saving…") : t("Update password")}
          </button>
        </form>
      </section>

      <section className="settings-group">
        <h2>{t("Backup recovery codes")}</h2>
        <p className="settings-note">{t("Use one-time backup codes to recover your account if you forget your password.")}</p>
        {codes ? (
          <div className="recovery-codes-box">
            <div className="recovery-codes-grid">
              {codes.map((code) => <code key={code}>{code}</code>)}
            </div>
            <div className="recovery-codes-actions">
              <button type="button" className="button button-secondary" onClick={copyCodes}>
                {copied ? <Check size={15} /> : <Copy size={15} />} {copied ? t("Copied") : t("Copy all codes")}
              </button>
              <button type="button" className="button button-secondary" onClick={downloadCodes}>
                <Download size={15} /> {t("Download .txt")}
              </button>
            </div>
          </div>
        ) : (
          <form className="settings-form" onSubmit={generateCodes}>
            <div className="auth-field">
              <label htmlFor="sec-recovery-pw">{t("Password to generate codes")}</label>
              <div className="field-with-icon password-field">
                <input id="sec-recovery-pw" type={showRecoveryPassword ? "text" : "password"} autoComplete="current-password" value={recoveryPassword} onChange={(e) => { setRecoveryPassword(e.target.value); setRecoveryError(null); }} required />
                <button type="button" className="password-toggle" aria-label={t(showRecoveryPassword ? "Hide password" : "Show password")} onClick={() => setShowRecoveryPassword((v) => !v)}>
                  {showRecoveryPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                </button>
              </div>
            </div>
            {recoveryError && <p className="form-error" role="alert">{recoveryError}</p>}
            <button className="button button-secondary" disabled={generating}>
              <KeyRound size={16} /> {generating ? t("Generating…") : t("Generate recovery codes")}
            </button>
          </form>
        )}
      </section>
    </>
  );
}
