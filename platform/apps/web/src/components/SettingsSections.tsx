import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Eye, EyeOff, Monitor, Trash2 } from "lucide-react";
import type { AppSettings, PrivacyAudience, PrivacySettings as PrivacyValues, SessionDevice, UserSummary } from "@snezhok/contracts";
import { api } from "../lib/api.js";
import { errorCopy, useT } from "../lib/i18n.js";
import { notificationPermission, registerServiceWorkerAndWebPush, requestNotificationPermission } from "../lib/notifications.js";
import { useApp } from "../state/AppContext.js";
import { AccountSecuritySection } from "./AccountSecuritySection.js";
import { CallDevices } from "./CallDevices.js";
import { Avatar, ConfirmDialog, Spinner, Toggle } from "./ui.js";

export function SettingsPage({ title, children }: { title: string; children: ReactNode }) {
  return <div className="settings-page"><h1>{title}</h1>{children}</div>;
}
export function SettingRow({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return <div className="setting-row"><span><strong>{title}</strong>{description && <small>{description}</small>}</span><div>{children}</div></div>;
}
export function SettingsGroup({ title, children }: { title: string; children: ReactNode }) {
  return <section className="settings-group"><h2>{title}</h2>{children}</section>;
}

export function ProfileSettings() {
  const t = useT();
  const app = useApp("me", "refreshBootstrap", "updateProfile", "announce");
  const me = app.me!;
  const [displayName, setDisplayName] = useState(me.displayName);
  const [statusText, setStatusText] = useState(me.statusText);
  const [bio, setBio] = useState(me.bio);
  const photoInput = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const uploadPhoto = async (file: File) => {
    setUploading(true);
    try {
      const attachment = await api.upload({ file, kind: "image", quality: "auto", stripLocation: true });
      await api.addProfilePhoto(attachment.id);
      await app.refreshBootstrap();
      app.announce(t("Profile photo saved."));
    } catch { app.announce(t("Could not update your profile photo. Try again.")); }
    finally { setUploading(false); }
  };
  const save = async (event: FormEvent) => {
    event.preventDefault();
    await app.updateProfile({ displayName: displayName.trim(), statusText: statusText.trim(), bio: bio.trim() });
  };
  return <SettingsPage title={t("Profile")}><div className="profile-summary"><Avatar user={me} size={80} /><span><strong>{me.displayName}</strong><small>@{me.username}</small></span><input ref={photoInput} hidden type="file" accept="image/*" onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void uploadPhoto(file); }} /><button className="button button-secondary" disabled={uploading} onClick={() => photoInput.current?.click()}>{uploading ? t("Uploading…") : t("Change photo")}</button></div><form className="settings-form" onSubmit={save}><label>{t("Display name")}<input value={displayName} onChange={(event) => setDisplayName(event.target.value)} maxLength={48} required /></label><label>{t("Status")}<input value={statusText} onChange={(event) => setStatusText(event.target.value)} maxLength={128} /></label><label>{t("Bio")}<textarea value={bio} onChange={(event) => setBio(event.target.value)} maxLength={512} rows={4} /></label><button className="button button-primary">{t("Save profile")}</button></form></SettingsPage>;
}

export function AccountSettings() {
  const t = useT();
  const app = useApp("logout", "announce");
  const [sessions, setSessions] = useState<SessionDevice[]>([]);
  const [password, setPassword] = useState("");
  const [showDeletePassword, setShowDeletePassword] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [revokeTarget, setRevokeTarget] = useState<SessionDevice | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [revoking, setRevoking] = useState(false);
  const [sessionStatus, setSessionStatus] = useState<"loading" | "ready" | "failed">("loading");
  const hasOtherSessions = sessions.some((session) => !session.current);
  const loadSessions = async () => {
    setSessionStatus("loading");
    try { setSessions((await api.settings.sessions()).sessions); setSessionStatus("ready"); }
    catch { setSessionStatus("failed"); }
  };
  useEffect(() => { void loadSessions(); }, []);
  const revokeOthers = async () => {
    setRevoking(true);
    try {
      await api.settings.revokeOtherSessions();
      setSessions((current) => current.filter((session) => session.current));
      app.announce(t("Signed out other devices."));
    } catch { app.announce(t("Could not sign out other devices. Try again.")); }
    finally { setRevoking(false); }
  };
  const revoke = async (session: SessionDevice) => {
    setRevokeTarget(null);
    try { await api.settings.revokeSession(session.id); setSessions((current) => current.filter((item) => item.id !== session.id)); }
    catch { app.announce(t("Could not sign out this device. Try again.")); }
  };
  const deleteConfirmed = async () => {
    setConfirmDelete(false); setDeleteError(null); setDeleting(true);
    try { await api.deleteAccount({ password, confirmation: "DELETE" }); await app.logout().catch(() => undefined); }
    catch (error) {
      const msg = t(errorCopy(error, "Account deletion failed."));
      setDeleteError(msg);
      app.announce(msg);
    }
    finally { setDeleting(false); }
  };
  return <SettingsPage title={t("Account")}><SettingsGroup title={t("Devices and sessions")}>{sessionStatus === "loading" && <p role="status">{t("Loading devices…")}</p>}{sessionStatus === "failed" && <p role="status">{t("Could not load devices.")}<button className="text-button" onClick={() => void loadSessions()}>{t("Retry")}</button></p>}{sessions.map((session) => <div className="session-row" key={session.id}><Monitor /><span><strong>{session.label}{session.current ? t(" (current)") : ""}</strong><small>{t(session.platform)} · {session.ipAddress}</small></span>{!session.current && <button className="text-button danger-text" onClick={() => setRevokeTarget(session)}>{t("Sign out")}</button>}</div>)}<button className="button button-secondary" disabled={revoking || sessionStatus !== "ready" || !hasOtherSessions} onClick={() => void revokeOthers()}>{t("Sign out other devices")}</button></SettingsGroup><AccountSecuritySection /><SettingsGroup title={t("Danger zone")}><form className="settings-form" onSubmit={(e) => { e.preventDefault(); setDeleteError(null); if (password) setConfirmDelete(true); }}><div className="auth-field"><label htmlFor="sec-delete-pw">{t("Password to confirm deletion")}</label><div className="field-with-icon password-field"><input id="sec-delete-pw" type={showDeletePassword ? "text" : "password"} autoComplete="current-password" value={password} onChange={(event) => { setPassword(event.target.value); setDeleteError(null); }} required /><button type="button" className="password-toggle" aria-label={t(showDeletePassword ? "Hide password" : "Show password")} onClick={() => setShowDeletePassword((v) => !v)}>{showDeletePassword ? <EyeOff size={17} /> : <Eye size={17} />}</button></div></div>{deleteError && <p className="form-error" role="alert">{deleteError}</p>}<button className="button button-danger" disabled={deleting}><Trash2 /> {deleting ? t("Deleting…") : t("Delete account")}</button></form></SettingsGroup>{revokeTarget && <ConfirmDialog title={t("Sign out device")} body={t("Sign out {name}?", { name: revokeTarget.label })} confirmLabel={t("Sign out")} destructive onCancel={() => setRevokeTarget(null)} onConfirm={() => void revoke(revokeTarget)} />}{confirmDelete && <ConfirmDialog title={t("Delete account")} body={t("Permanently delete your account and all active sessions?")} confirmLabel={t("Delete account")} destructive onCancel={() => setConfirmDelete(false)} onConfirm={() => void deleteConfirmed()} />}</SettingsPage>;
}

const audienceOptions: Record<PrivacyAudience, string> = { everyone: "Everyone", contacts: "Friends only", nobody: "Nobody" };
const privacyFields = [
  { key: "directMessages", title: "Direct messages", question: "Who can message you directly" },
  { key: "groupInvites", title: "Group invites", question: "Who can add you to groups" },
  { key: "profilePhotos", title: "Profile photos", question: "Who can see your profile photo" },
] as const;

export function PrivacySettings() {
  const t = useT();
  const app = useApp("bootstrap", "updateSettings", "removeFriendEntry", "announce");
  const settings = app.bootstrap!.settings;
  const blocked = app.bootstrap!.friends.filter((entry) => entry.relationship === "blocked");
  const unblock = async (userId: string) => {
    try { await api.unblockUser(userId); app.removeFriendEntry(userId); app.announce(t("User unblocked.")); }
    catch (error) { app.announce(t(errorCopy(error, "Could not unblock user."))); }
  };
  return <SettingsPage title={t("Privacy and safety")}><PrivacyAudiences /><SettingsGroup title={t("Activity")}><SettingRow title={t("Read receipts")} description={t("Let people know when you have read a message.")}><Toggle label={t("Read receipts")} checked={settings.readReceipts} onChange={(value) => void app.updateSettings({ readReceipts: value })} /></SettingRow><SettingRow title={t("Show last seen")} description={t("Friends can see when you were last active.")}><Toggle label={t("Show last seen")} checked={settings.showLastSeen} onChange={(value) => void app.updateSettings({ showLastSeen: value })} /></SettingRow></SettingsGroup><SettingsGroup title={t("Media")}><SettingRow title={t("Strip location metadata")} description={t("Remove embedded GPS data from compressed photos and videos.")}><Toggle label={t("Strip location metadata")} checked={settings.stripMediaLocation} onChange={(value) => void app.updateSettings({ stripMediaLocation: value })} /></SettingRow></SettingsGroup><SettingsGroup title={t("Blocked users")}>{blocked.length ? blocked.map((entry) => <div className="session-row" key={entry.user.id}><Avatar user={entry.user} size={36} /><span><strong>{entry.user.displayName}</strong><small>@{entry.user.username}</small></span><button className="button button-secondary" onClick={() => void unblock(entry.user.id)}>{t("Unblock")}</button></div>) : <p className="settings-note">{t("You have not blocked anyone.")}</p>}</SettingsGroup></SettingsPage>;
}

function PrivacyAudiences() {
  const t = useT();
  const { online, verified } = useApp("online", "verified");
  const available = online && verified;
  const [privacy, setPrivacy] = useState<PrivacyValues | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [loadFailed, setLoadFailed] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const saveLock = useRef(false);
  useEffect(() => {
    if (!available) return;
    const controller = new AbortController();
    setLoadFailed(false);
    void api.privacy.get(controller.signal).then((r) => { if (!controller.signal.aborted) setPrivacy(r.privacy); }).catch(() => { if (!controller.signal.aborted) setLoadFailed(true); });
    return () => controller.abort();
  }, [attempt, available]);
  const save = async (key: keyof PrivacyValues, value: PrivacyAudience) => {
    if (!available || saveLock.current || privacy?.[key] === value) return;
    saveLock.current = true; setSaving(true); setSaveFailed(false);
    try { setPrivacy((await api.privacy.update({ [key]: value })).privacy); }
    catch { setSaveFailed(true); }
    finally { saveLock.current = false; setSaving(false); }
  };
  return <SettingsGroup title={t("Who can reach you")}>{!available && <p className="settings-note">{t("Connect to manage privacy settings.")}</p>}{available && loadFailed && <p className="form-error" role="alert">{t("Could not load privacy settings.")} <button className="text-button" onClick={() => setAttempt((v) => v + 1)}>{t("Retry")}</button></p>}{available && !loadFailed && !privacy && <Spinner label={t("Loading privacy settings…")} />}{saving && <span className="sr-only" role="status">{t("Saving…")}</span>}{saveFailed && <p className="form-error" role="alert">{t("Could not save privacy settings. Choose the option again to retry.")}</p>}{privacy && privacyFields.map(({ key, title, question }) => <SettingRow key={key} title={t(title)} description={t(question)}><select aria-label={t(question)} value={privacy[key]} disabled={!available || saving} onChange={(e) => void save(key, e.target.value as PrivacyAudience)}>{Object.entries(audienceOptions).map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}</select></SettingRow>)}</SettingsGroup>;
}

export function NotificationSettings() {
  const t = useT();
  const app = useApp("bootstrap", "updateSettings");
  const settings = app.bootstrap!.settings;
  const enabled = settings.quietHoursStart != null && settings.quietHoursEnd != null;
  const [permission, setPermission] = useState(notificationPermission);
  useEffect(() => {
    const refresh = () => setPermission(notificationPermission());
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, []);
  const enableNotifications = async () => {
    const result = await requestNotificationPermission();
    setPermission(result);
    if (result === "granted") {
      const vapid = await api.vapidKey().catch(() => null);
      const sub = await registerServiceWorkerAndWebPush(vapid?.publicKey);
      if (sub?.endpoint && sub.keys?.p256dh && sub.keys?.auth) {
        const installationId = localStorage.getItem("snezhok.web.install") || (() => { const id = crypto.randomUUID(); localStorage.setItem("snezhok.web.install", id); return id; })();
        await api.registerPushDevice({ token: sub.endpoint, installationId, appVersion: "3.0.0", platform: "web", provider: "webpush", webPushSubscription: { endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } } }).catch(() => undefined);
      }
    }
  };
  const updateQuiet = (patch: Partial<AppSettings>) => void app.updateSettings(patch);
  return <SettingsPage title={t("Notifications")}><SettingsGroup title={t("Desktop notifications")}><SettingRow title={t("Browser permission")}><button className="button button-secondary" disabled={permission !== "default"} onClick={() => void enableNotifications()}>{t("Enable desktop notifications")}</button><small role="status">{permission === "granted" ? t("Allowed") : permission === "denied" ? t("Blocked in browser settings") : permission === "default" ? t("Permission needed") : t("Unavailable in this browser")}</small></SettingRow><SettingRow title={t("Messages")}><Toggle label={t("Message notifications")} checked={settings.messageNotifications !== false} onChange={(value) => void app.updateSettings({ messageNotifications: value })} /></SettingRow><SettingRow title={t("Calls")}><Toggle label={t("Call notifications")} checked={settings.callNotifications !== false} onChange={(value) => void app.updateSettings({ callNotifications: value })} /></SettingRow><SettingRow title={t("Show message and caller previews")}><Toggle label={t("Notification previews")} checked={settings.notificationPreviews !== false} onChange={(value) => void app.updateSettings({ notificationPreviews: value })} /></SettingRow><SettingRow title={t("Play a sound")}><Toggle label={t("Notification sound")} checked={settings.notificationSound !== false} onChange={(value) => void app.updateSettings({ notificationSound: value })} /></SettingRow></SettingsGroup><SettingsGroup title={t("Quiet hours")}><SettingRow title={t("Enable schedule")} description={t("Silence notifications during this local-time window.")}><Toggle label={t("Quiet hours")} checked={enabled} onChange={(value) => updateQuiet(value ? { quietHoursStart: 1320, quietHoursEnd: 480, quietHoursTimezoneOffsetMinutes: new Date().getTimezoneOffset(), quietHoursDays: [0, 1, 2, 3, 4, 5, 6] } : { quietHoursStart: null, quietHoursEnd: null })} /></SettingRow>{enabled && <><SettingRow title={t("Starts")}><input type="time" aria-label={t("Quiet hours start")} value={minutesToTime(settings.quietHoursStart ?? 1320)} onChange={(e) => updateQuiet({ quietHoursStart: timeToMinutes(e.target.value), quietHoursTimezoneOffsetMinutes: new Date().getTimezoneOffset() })} /></SettingRow><SettingRow title={t("Ends")}><input type="time" aria-label={t("Quiet hours end")} value={minutesToTime(settings.quietHoursEnd ?? 480)} onChange={(e) => updateQuiet({ quietHoursEnd: timeToMinutes(e.target.value), quietHoursTimezoneOffsetMinutes: new Date().getTimezoneOffset() })} /></SettingRow><div className="quiet-days">{[t("Sun"), t("Mon"), t("Tue"), t("Wed"), t("Thu"), t("Fri"), t("Sat")].map((day, index) => { const days = settings.quietHoursDays ?? [0, 1, 2, 3, 4, 5, 6]; return <label key={day}><input type="checkbox" checked={days.includes(index)} onChange={(e) => { const next = e.target.checked ? [...days, index] : days.filter((v) => v !== index); if (next.length) updateQuiet({ quietHoursDays: next.sort() }); }} />{t(day)}</label>; })}</div></>}</SettingsGroup></SettingsPage>;
}

export function VoiceSettings() {
  const t = useT();
  const app = useApp("bootstrap", "updateSettings");
  const settings = app.bootstrap!.settings;
  return <SettingsPage title={t("Voice and video")}><SettingsGroup title={t("Devices")}><CallDevices /></SettingsGroup><SettingsGroup title={t("Processing")}><SettingRow title={t("Noise suppression")} description={t("High enables DSP noise gate and vocal filter.")}><select value={settings.noiseSuppression} onChange={(e) => void app.updateSettings({ noiseSuppression: e.target.value as AppSettings["noiseSuppression"] })}><option value="off">{t("Off")}</option><option value="standard">{t("Standard")}</option><option value="high">{t("High")}</option></select></SettingRow><SettingRow title={t("Echo cancellation")}><Toggle label={t("Echo cancellation")} checked={settings.echoCancellation} onChange={(v) => void app.updateSettings({ echoCancellation: v })} /></SettingRow><SettingRow title={t("Automatic gain control")}><Toggle label={t("Automatic gain control")} checked={settings.autoGainControl} onChange={(v) => void app.updateSettings({ autoGainControl: v })} /></SettingRow><SettingRow title={t("Push-to-Talk")} description={t("Keep mic muted until Push-to-Talk hotkey is held.")}><Toggle label={t("Push-to-Talk")} checked={settings.pushToTalk} onChange={(v) => void app.updateSettings({ pushToTalk: v })} /></SettingRow></SettingsGroup></SettingsPage>;
}

export function AdminSettings() {
  const t = useT();
  const app = useApp("bootstrap", "me", "announce");
  const servers = app.bootstrap!.servers.filter((server) => server.ownerId === app.me?.id);
  const [serverId, setServerId] = useState(servers[0]?.id ?? "");
  const [members, setMembers] = useState<Array<{ user: UserSummary; role: "owner" | "admin" | "moderator" | "member" }>>([]);
  const [loading, setLoading] = useState(false);
  const [removeTarget, setRemoveTarget] = useState<{ user: UserSummary; role: string } | null>(null);
  useEffect(() => {
    if (!serverId) { setMembers([]); return; }
    setLoading(true);
    api.serverMembers(serverId).then((r) => setMembers(r.members)).catch((err) => app.announce(t(errorCopy(err, "Could not load members.")))).finally(() => setLoading(false));
  }, [app.announce, serverId, t]);
  const remove = async (member: { user: UserSummary; role: string }) => {
    try { await api.removeServerMember(serverId, member.user.id); setMembers((c) => c.filter((item) => item.user.id !== member.user.id)); app.announce(t("Member removed.")); }
    catch (err) { app.announce(t(errorCopy(err, "Could not remove member."))); }
    finally { setRemoveTarget(null); }
  };
  return <SettingsPage title={t("Administration")}><SettingsGroup title={t("Server members")}>{servers.length ? <><label className="settings-form">{t("Server")}<select value={serverId} onChange={(e) => setServerId(e.target.value)}>{servers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>{loading ? <p className="settings-note">{t("Loading members…")}</p> : members.map((m) => <div className="session-row" key={m.user.id}><Avatar user={m.user} size={36} /><span><strong>{m.user.displayName}</strong><small>{t(m.role)}</small></span>{m.role !== "owner" && m.user.id !== app.me?.id && <button className="text-button danger-text" onClick={() => setRemoveTarget(m)}>{t("Remove")}</button>}</div>)}</> : <p className="settings-note">{t("Create or own a server to manage its members here.")}</p>}</SettingsGroup>{removeTarget && <ConfirmDialog title={t("Remove member")} body={t("Remove {name} from this server?", { name: removeTarget.user.displayName })} confirmLabel={t("Remove")} destructive onCancel={() => setRemoveTarget(null)} onConfirm={() => void remove(removeTarget)} />}</SettingsPage>;
}

function minutesToTime(minutes: number) { return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`; }
function timeToMinutes(value: string) { const [hours = 0, minutes = 0] = value.split(":").map(Number); return hours * 60 + minutes; }
