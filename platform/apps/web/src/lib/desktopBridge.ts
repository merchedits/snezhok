import type { Message } from "@snezhok/contracts";

export interface DesktopPreferences {
  serverOrigin: string;
  closeToTray: boolean;
  startOnLogin: boolean;
  pushToTalkShortcut: string;
  muteShortcut: string;
  deafenShortcut: string;
  hardwareAcceleration: boolean;
}

export interface DesktopVaultSession {
  serverOrigin: string;
  userId: string;
  username: string;
  accessToken: string;
  refreshToken: string;
  expiresAtMs: number;
}

export interface DesktopFtsHit {
  streamId: string;
  messageId: string;
  sequence: number;
  createdAt: number;
  senderName: string;
  snippet: string;
  payload: Message;
}

export interface DesktopDiagnostics {
  appVersion: string;
  os: string;
  arch: string;
  vaultBackend: string;
  autostartEnabled: boolean;
  activeTransfers: number;
  activeShortcuts: string[];
  dbStats: { dbBytes: number; cachedMessages: number; outboxCount: number; draftCount: number } | null;
}

interface TauriGlobal {
  core?: { invoke: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T> };
  event?: { listen: <T>(event: string, cb: (event: { payload: T }) => void) => Promise<() => void> };
}

function tauri(): TauriGlobal | null {
  if (typeof window === "undefined") return null;
  const global = (window as unknown as { __TAURI__?: TauriGlobal }).__TAURI__;
  return global?.core?.invoke ? global : null;
}

export function isDesktopApp(): boolean {
  return tauri() !== null;
}

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T | null> {
  const runtime = tauri();
  if (!runtime?.core) return null;
  return runtime.core.invoke<T>(cmd, args);
}

export async function listenDesktopEvent<T>(name: string, handler: (payload: T) => void): Promise<() => void> {
  const runtime = tauri();
  if (!runtime?.event) return () => undefined;
  return runtime.event.listen<T>(name, (event) => handler(event.payload));
}

export interface DesktopHttpRequest {
  method: string;
  url: string;
  headers: Record<string, string>;
  bodyText?: string;
  bodyBase64?: string;
  timeoutMs?: number;
}

export interface DesktopHttpResponse {
  status: number;
  headers: Record<string, string>;
  bodyText: string;
}

export const desktop = {
  isDesktop: isDesktopApp,
  httpRequest: (request: DesktopHttpRequest) => invoke<DesktopHttpResponse>("desktop_http_request", { request }),
  windowMinimize: () => invoke<void>("window_minimize"),
  windowToggleMaximize: () => invoke<boolean>("window_toggle_maximize"),
  windowIsMaximized: () => invoke<boolean>("window_is_maximized"),
  windowClose: () => invoke<void>("window_close"),
  windowStartDrag: () => invoke<void>("window_start_drag"),
  getPreferences: () => invoke<DesktopPreferences>("get_desktop_preferences"),
  updatePreferences: (prefs: DesktopPreferences) => invoke<DesktopPreferences>("update_desktop_preferences", { prefs }),
  loadVaultSession: () => invoke<DesktopVaultSession | null>("load_vault_session"),
  saveVaultSession: (session: DesktopVaultSession) => invoke<void>("save_vault_session", { session }),
  clearVaultSession: (wipeAccountId?: string) => invoke<void>("clear_vault_session", { wipeAccountId: wipeAccountId ?? null }),
  saveKv: (accountId: string, key: string, value: unknown) => invoke<void>("db_save_kv", { accountId, key, value }),
  loadKv: <T>(accountId: string, key: string) => invoke<T | null>("db_load_kv", { accountId, key }),
  upsertMessages: (accountId: string, streamId: string, messages: Message[]) => invoke<number>("db_upsert_messages", {
    accountId,
    streamId,
    records: messages.map((m) => ({
      streamId,
      messageId: m.id,
      clientId: m.clientId ?? null,
      sequence: m.sequence,
      createdAt: m.createdAt,
      senderName: m.sender.displayName,
      text: m.deletedAt ? "" : m.text,
      payload: m,
    })),
  }),
  loadMessages: (accountId: string, streamId: string, limit = 150) => invoke<Message[]>("db_load_messages", { accountId, streamId, limit }),
  searchMessagesFts: (accountId: string, query: string, streamId?: string, limit = 40) =>
    invoke<DesktopFtsHit[]>("db_search_messages_fts", { accountId, query, streamId: streamId ?? null, limit }),
  wipeAccount: (accountId: string) => invoke<void>("db_wipe_account", { accountId }),
  updateBadge: (unreadCount: number, inCall: boolean) => invoke<void>("update_badge_status", { unreadCount, inCall }),
  notify: (title: string, body: string, urgent = false) => invoke<void>("notify_desktop", { title, body, urgent }),
  diagnostics: (accountId?: string) => invoke<DesktopDiagnostics>("get_desktop_diagnostics", { accountId: accountId ?? null }),
  onPttState: (cb: (active: boolean) => void) => listenDesktopEvent<{ active: boolean }>("desktop://ptt-state", (e) => cb(e.active)),
  onAudioAction: (cb: (action: "toggle-mute" | "toggle-deafen") => void) =>
    listenDesktopEvent<{ action: "toggle-mute" | "toggle-deafen" }>("desktop://audio-action", (e) => cb(e.action)),
};
