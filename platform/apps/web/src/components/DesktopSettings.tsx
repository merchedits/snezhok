import { useEffect, useId, useState, type FormEvent, type KeyboardEvent } from "react";
import { X } from "lucide-react";
import { desktop, type DesktopDiagnostics, type DesktopPreferences } from "../lib/desktopBridge.js";
import { useT } from "../lib/i18n.js";
import { useApp } from "../state/AppContext.js";
import { Spinner, Toggle } from "./ui.js";

function formatCombo(event: KeyboardEvent<HTMLInputElement>): string | null {
  const key = event.key;
  if (["Control", "Shift", "Alt", "Meta"].includes(key)) return null;
  const parts: string[] = [];
  if (event.ctrlKey) parts.push("Ctrl");
  if (event.altKey) parts.push("Alt");
  if (event.shiftKey) parts.push("Shift");
  if (event.metaKey) parts.push("Super");
  const label = key === " " ? "Space" : key.length === 1 ? key.toUpperCase() : key;
  parts.push(label);
  return parts.join("+");
}

function ShortcutField({ label, value, placeholder, onChange }: {
  label: string;
  value: string;
  placeholder: string;
  onChange: (next: string) => void;
}) {
  const t = useT();
  const id = useId();
  const [recording, setRecording] = useState(false);

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    event.preventDefault();
    if (event.key === "Escape") { setRecording(false); event.currentTarget.blur(); return; }
    if (event.key === "Backspace" || event.key === "Delete") { onChange(""); setRecording(false); return; }
    const combo = formatCombo(event);
    if (combo) { onChange(combo); setRecording(false); event.currentTarget.blur(); }
  };

  return (
    <div className="auth-field">
      <label htmlFor={id}>{label}</label>
      <div className={`field-with-icon password-field shortcut-field ${recording ? "is-recording" : ""}`}>
        <input
          id={id}
          readOnly
          value={recording ? t("Press keys…") : value}
          placeholder={placeholder || t("Click to record shortcut…")}
          onFocus={() => setRecording(true)}
          onBlur={() => setRecording(false)}
          onKeyDown={onKeyDown}
        />
        {value && !recording && (
          <button type="button" className="password-toggle" aria-label={t("Clear shortcut")} onClick={() => onChange("")}>
            <X size={15} />
          </button>
        )}
      </div>
    </div>
  );
}

export function DesktopSettings() {
  const t = useT();
  const app = useApp("me", "announce");
  const [prefs, setPrefs] = useState<DesktopPreferences | null>(null);
  const [diag, setDiag] = useState<DesktopDiagnostics | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    void desktop.getPreferences().then((value) => { if (value) setPrefs(value); });
    void desktop.diagnostics(app.me?.id).then((value) => { if (value) setDiag(value); });
  }, [app.me?.id]);

  if (!prefs) {
    return (
      <div className="settings-page">
        <h1>{t("Desktop & Hotkeys")}</h1>
        <div className="search-loading"><Spinner label={t("Loading desktop settings…")} /></div>
      </div>
    );
  }

  const save = async (next: DesktopPreferences) => {
    setSaving(true);
    try {
      const saved = await desktop.updatePreferences(next);
      if (saved) {
        setPrefs(saved);
        app.announce(t("Desktop settings saved."));
      }
    } catch {
      app.announce(t("Could not save desktop settings."));
    } finally {
      setSaving(false);
    }
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    void save(prefs);
  };

  return (
    <div className="settings-page">
      <h1>{t("Desktop & Hotkeys")}</h1>
      <section className="settings-group">
        <h2>{t("Windows integration")}</h2>
        <div className="setting-row">
          <span><strong>{t("Keep running in system tray")}</strong><small>{t("Minimize to tray when closing the window so calls keep ringing.")}</small></span>
          <Toggle label={t("Keep running in system tray")} checked={prefs.closeToTray} disabled={saving} onChange={(closeToTray) => void save({ ...prefs, closeToTray })} />
        </div>
        <div className="setting-row">
          <span><strong>{t("Launch when Windows starts")}</strong><small>{t("Start minimized in the system tray automatically at login.")}</small></span>
          <Toggle label={t("Launch when Windows starts")} checked={prefs.startOnLogin} disabled={saving} onChange={(startOnLogin) => void save({ ...prefs, startOnLogin })} />
        </div>
      </section>
      <section className="settings-group">
        <h2>{t("Global voice hotkeys")}</h2>
        <form className="settings-form" onSubmit={onSubmit}>
          <ShortcutField label={t("Push-to-Talk shortcut")} value={prefs.pushToTalkShortcut} placeholder="Alt+V" onChange={(pushToTalkShortcut) => setPrefs({ ...prefs, pushToTalkShortcut })} />
          <ShortcutField label={t("Toggle Mute shortcut")} value={prefs.muteShortcut} placeholder="Ctrl+Shift+M" onChange={(muteShortcut) => setPrefs({ ...prefs, muteShortcut })} />
          <ShortcutField label={t("Toggle Deafen shortcut")} value={prefs.deafenShortcut} placeholder="Ctrl+Shift+D" onChange={(deafenShortcut) => setPrefs({ ...prefs, deafenShortcut })} />
          <button className="button button-primary" disabled={saving}>{t("Save desktop settings")}</button>
        </form>
      </section>
      {diag && (
        <section className="settings-group">
          <h2>{t("About app")}</h2>
          <p className="settings-note">
            Снежок v{diag.appVersion}
            {diag.dbStats ? ` · ${t("Local cache: {count} messages ({kb} KB)", { count: diag.dbStats.cachedMessages, kb: Math.round(diag.dbStats.dbBytes / 1024) })}` : ""}
          </p>
        </section>
      )}
    </div>
  );
}
