import { useT } from "../lib/i18n.js";
import { useEffect, useMemo, useState } from "react";
import {
  Accessibility, Bell, Database, Gauge, Globe2, Headphones, Laptop, LogOut, Monitor, Search, Shield, ShieldCheck, UserRound, X,
} from "lucide-react";
import type { AppSettings, UserSummary } from "@snezhok/contracts";
import { productCapabilities } from "../config/productCapabilities.js";
import { desktop } from "../lib/desktopBridge.js";
import { useApp } from "../state/AppContext.js";
import { DesktopSettings } from "./DesktopSettings.js";
import {
  AccountSettings, AdminSettings, NotificationSettings, PrivacySettings, ProfileSettings, SettingRow, SettingsGroup, SettingsPage, VoiceSettings,
} from "./SettingsSections.js";
import { ConfirmDialog, IconButton, Toggle } from "./ui.js";

type Section = "profile" | "account" | "privacy" | "notifications" | "storage" | "appearance" | "voice" | "desktop" | "accessibility" | "language" | "advanced" | "admin";

const BASE_SECTIONS: { id: Section; label: string; icon: React.ReactNode }[] = [
  { id: "profile", label: "Profile", icon: <UserRound /> },
  { id: "account", label: "Account", icon: <Shield /> },
  { id: "privacy", label: "Privacy and safety", icon: <ShieldCheck /> },
  { id: "notifications", label: "Notifications and sounds", icon: <Bell /> },
  { id: "storage", label: "Data and storage", icon: <Database /> },
  { id: "appearance", label: "Appearance", icon: <Monitor /> },
  { id: "voice", label: "Voice and video", icon: <Headphones /> },
  { id: "accessibility", label: "Accessibility", icon: <Accessibility /> },
  { id: "language", label: "Language", icon: <Globe2 /> },
  { id: "advanced", label: "Advanced", icon: <Gauge /> },
];

export function Settings() {
  const t = useT();
  const app = useApp("me", "bootstrap", "online", "socketConnected", "settingsSection", "setSettingsOpen", "logout", "updateSettings", "clearOfflineCache");
  const [section, setSection] = useState<Section | null>(() => app.settingsSection ?? (window.matchMedia?.("(max-width: 679px)").matches ? null : "profile"));
  const [renderedSection, setRenderedSection] = useState<Section | null>(section);
  useEffect(() => { if (section) setRenderedSection(section); }, [section]);
  const [query, setQuery] = useState("");
  const [confirmLogout, setConfirmLogout] = useState(false);
  const isDesktop = desktop.isDesktop();
  const isAdmin = Boolean((app.me as UserSummary & { isAdmin?: boolean } | null)?.isAdmin);
  const canAdmin = productCapabilities.servers && (isAdmin || Boolean(app.me && app.bootstrap?.servers.some((server) => server.ownerId === app.me?.id)));
  const sections = useMemo(() => [
    ...BASE_SECTIONS.slice(0, 7),
    ...(isDesktop ? [{ id: "desktop" as const, label: "Desktop & Hotkeys", icon: <Laptop /> }] : []),
    ...BASE_SECTIONS.slice(7),
    ...(canAdmin ? [{ id: "admin" as const, label: "Administration", icon: <ShieldCheck /> }] : []),
  ].filter((item) => t(item.label).toLowerCase().includes(query.toLowerCase())), [canAdmin, isDesktop, query, t]);

  useEffect(() => {
    const close = (event: KeyboardEvent) => { if (event.key === "Escape" && !event.defaultPrevented && !document.querySelector(".dialog-backdrop")) app.setSettingsOpen(false); };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [app]);

  const displayedSection = section ?? renderedSection;
  const settings = app.bootstrap!.settings;

  return (
    <div className={`settings-screen ${section ? "has-page" : ""}`} role="dialog" aria-modal="true" aria-label={t("Settings")}>
      <aside className="settings-sidebar">
        <div className="settings-sidebar-inner">
          <div className="settings-mobile-header">
            <strong>{t("Settings")}</strong>
            <IconButton label={t("Close settings")} className="settings-mobile-close" onClick={() => app.setSettingsOpen(false)}><X /></IconButton>
          </div>
          <label className="settings-search"><Search /><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("Search settings")} /></label>
          <nav>{sections.map((item) => <button key={item.id} className={section === item.id ? "is-selected" : ""} onClick={() => setSection(item.id)}>{item.icon}{t(item.label)}</button>)}</nav>
          <button className="settings-logout" onClick={() => setConfirmLogout(true)}><LogOut />{t("Sign out")}</button>
        </div>
      </aside>
      <main className="settings-content">
        <button className="settings-back" onClick={() => setSection(null)}>{t("Back")}</button>
        <IconButton label={t("Close settings")} className="settings-close" onClick={() => app.setSettingsOpen(false)}><X /></IconButton>
        {displayedSection === "profile" && <ProfileSettings />}
        {displayedSection === "account" && <AccountSettings />}
        {displayedSection === "privacy" && <PrivacySettings />}
        {displayedSection === "notifications" && <NotificationSettings />}
        {displayedSection === "storage" && (
          <SettingsPage title={t("Data and storage")}>
            <SettingsGroup title={t("Upload")}><SettingRow title={t("Default media quality")}><select value={settings.defaultUploadQuality} onChange={(e) => void app.updateSettings({ defaultUploadQuality: e.target.value as AppSettings["defaultUploadQuality"] })}><option value="data-saver">{t("Data saver")}</option><option value="auto">{t("Auto")}</option><option value="high">{t("High quality")}</option><option value="original">{t("Original")}</option></select></SettingRow></SettingsGroup>
            <SettingsGroup title={t("Automatic download")}><SettingRow title={t("Wi-Fi")}><Toggle label={t("Auto-download on Wi-Fi")} checked={settings.autoDownloadWifi} onChange={(v) => void app.updateSettings({ autoDownloadWifi: v })} /></SettingRow><SettingRow title={t("Mobile data")}><Toggle label={t("Auto-download on mobile data")} checked={settings.autoDownloadMobile} onChange={(v) => void app.updateSettings({ autoDownloadMobile: v })} /></SettingRow></SettingsGroup>
            <SettingsGroup title={t("Cache")}><SettingRow title={t("Local message cache")} description={t("Recent messages, drafts, and queued sends are stored locally.")}><button className="button button-secondary" onClick={() => void app.clearOfflineCache()}>{t("Clear offline data")}</button></SettingRow></SettingsGroup>
          </SettingsPage>
        )}
        {displayedSection === "appearance" && (
          <SettingsPage title={t("Appearance")}>
            <div className="appearance-preview" role="group" aria-label={t("Message preview")}>
              <div className="bubble-row"><div className="message-bubble"><p className="message-text">{t("Coffee tomorrow?")}</p></div></div>
              <div className="bubble-row is-mine"><div className="message-bubble"><p className="message-text">{t("Yes! See you at ten.")}</p></div></div>
            </div>
            <SettingsGroup title={t("Theme")}><SettingRow title={t("Color theme")}><select value={settings.theme} onChange={(e) => void app.updateSettings({ theme: e.target.value as AppSettings["theme"] })}><option value="system">{t("System")}</option><option value="light">{t("Light")}</option><option value="dark">{t("Dark")}</option></select></SettingRow></SettingsGroup>
            <SettingsGroup title={t("Messages")}>
              <SettingRow title={t("Text size")}><span className="slider-control"><input type="range" min={0.85} max={1.3} step={0.05} value={settings.fontScale} onChange={(e) => void app.updateSettings({ fontScale: Number(e.target.value) })} aria-label={t("Text size")} /><output>{Math.round(settings.fontScale * 100)}%</output></span></SettingRow>
              <SettingRow title={t("Density")}><select value={settings.density} onChange={(e) => void app.updateSettings({ density: e.target.value as AppSettings["density"] })}><option value="compact">{t("Compact")}</option><option value="comfortable">{t("Comfortable")}</option></select></SettingRow>
              <SettingRow title={t("Bubble radius")}><span className="slider-control"><input type="range" min={6} max={20} value={settings.bubbleRadius} onChange={(e) => void app.updateSettings({ bubbleRadius: Number(e.target.value) })} aria-label={t("Bubble radius")} /><output>{settings.bubbleRadius} px</output></span></SettingRow>
            </SettingsGroup>
          </SettingsPage>
        )}
        {displayedSection === "voice" && <VoiceSettings />}
        {displayedSection === "desktop" && isDesktop && <DesktopSettings />}
        {displayedSection === "accessibility" && (
          <SettingsPage title={t("Accessibility")}>
            <SettingsGroup title={t("Display")}><SettingRow title={t("Reduced motion")}><Toggle label={t("Reduced motion")} checked={settings.reducedMotion} onChange={(v) => void app.updateSettings({ reducedMotion: v })} /></SettingRow><SettingRow title={t("Higher contrast")}><Toggle label={t("Higher contrast")} checked={settings.highContrast} onChange={(v) => void app.updateSettings({ highContrast: v })} /></SettingRow></SettingsGroup>
          </SettingsPage>
        )}
        {displayedSection === "language" && (
          <SettingsPage title={t("Language")}>
            <SettingsGroup title={t("Application language")}><label className="radio-row"><input type="radio" checked={settings.language === "en"} onChange={() => void app.updateSettings({ language: "en" })} /> English</label><label className="radio-row"><input type="radio" checked={settings.language === "ru"} onChange={() => void app.updateSettings({ language: "ru" })} /> Русский</label></SettingsGroup>
          </SettingsPage>
        )}
        {displayedSection === "advanced" && (
          <SettingsPage title={t("Advanced")}>
            <SettingsGroup title={t("Keyboard shortcuts")}>
              <SettingRow title={t("Global search")}><kbd className="shortcut-kbd">Ctrl / ⌘ + K</kbd></SettingRow>
              <SettingRow title={t("Edit last message")}><kbd className="shortcut-kbd">↑</kbd></SettingRow>
              <SettingRow title={t("Send message")}><kbd className="shortcut-kbd">Enter</kbd></SettingRow>
              <SettingRow title={t("New line")}><kbd className="shortcut-kbd">Shift + Enter</kbd></SettingRow>
              <SettingRow title={t("Close panel or cancel")}><kbd className="shortcut-kbd">Esc</kbd></SettingRow>
            </SettingsGroup>
            <SettingsGroup title={t("Diagnostics")}><button className="button button-secondary" onClick={() => {
              const data = JSON.stringify({ online: app.online, realtime: app.socketConnected, desktop: isDesktop, userAgent: navigator.userAgent, time: new Date().toISOString() }, null, 2);
              const link = document.createElement("a"); link.href = URL.createObjectURL(new Blob([data], { type: "application/json" })); link.download = "snezhok-diagnostics.json"; link.click(); URL.revokeObjectURL(link.href);
            }}>{t("Export diagnostics")}</button></SettingsGroup>
          </SettingsPage>
        )}
        {displayedSection === "admin" && canAdmin && <AdminSettings />}
      </main>
      {confirmLogout && (
        <ConfirmDialog
          title={t("Sign out of Снежок?")}
          body={t("You can sign back in anytime with your username and password.")}
          confirmLabel={t("Sign out")}
          destructive
          onCancel={() => setConfirmLogout(false)}
          onConfirm={() => { setConfirmLogout(false); void app.logout(); }}
        />
      )}
    </div>
  );
}
