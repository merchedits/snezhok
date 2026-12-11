import type {
  ApiError,
  AppSettings,
  Attachment,
  BootstrapPayload,
  CursorPage,
  ConversationSummary,
  FriendEntry,
  Id,
  Message,
  MessageKind,
  PrivacySettings,
  SessionDevice,
  UploadQuality,
  UserSummary,
  UserProfile,
} from "@snezhok/contracts";

import { conversationEnvelopeSchema, idSchema, messageContextSchema, messageEnvelopeSchema, messagesEnvelopeSchema, privacyEnvelopeSchema, searchEnvelopeSchema, usersEnvelopeSchema } from "@snezhok/contracts";
import { desktop } from "./desktopBridge.js";
import { API_BASE, clearDesktopTokens, desktopFetch, getApiBase, getDesktopAccessToken, getDesktopOrigin, getDesktopRefreshToken, hydrateDesktopTransport, normalizeResourceUrls, persistDesktopTokens, runDesktopAuth, setDesktopOrigin } from "./desktopTransport.js";
import { uploadChunkedFile, type UploadInput } from "./apiUpload.js";

export { API_BASE, getApiBase, getDesktopAccessToken, getDesktopOrigin, hydrateDesktopTransport, setDesktopOrigin };
export type { UploadInput };
export type ConversationPreferences = Partial<Pick<ConversationSummary, "pinned" | "archived" | "muted">>;
export type DeleteScope = "me" | "everyone";

export class RequestError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: Record<string, string[]> | undefined;

  constructor(status: number, payload: Partial<ApiError>) {
    super(payload.message || `Request failed (${status})`);
    this.name = "RequestError";
    this.status = status;
    this.code = payload.code || "request_failed";
    this.details = payload.details;
  }
}

const REQUEST_TIMEOUT_MS = 20_000;
const UPLOAD_TIMEOUT_MS = 120_000;
let refreshInFlight: Promise<boolean> | null = null;
let authGeneration = 0;
let sessionController = new AbortController();

function resetSessionBoundary(): void {
  authGeneration += 1;
  sessionController.abort(new DOMException("Authentication session changed", "AbortError"));
  sessionController = new AbortController();
  refreshInFlight = null;
}

function terminalAuthFailure(): void {
  window.dispatchEvent(new Event("snezhok:auth-expired"));
}

async function fetchBounded(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  if (desktop.isDesktop()) {
    return desktopFetch(url, init, timeoutMs);
  }
  const controller = new AbortController();
  const onAbort = () => controller.abort(init.signal?.reason);
  if (init.signal) {
    if (init.signal.aborted) controller.abort(init.signal.reason);
    else init.signal.addEventListener("abort", onAbort, { once: true });
  }
  const timer = window.setTimeout(() => controller.abort(new DOMException("Request timed out", "TimeoutError")), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    window.clearTimeout(timer);
    init.signal?.removeEventListener("abort", onAbort);
  }
}

function refreshSession(): Promise<boolean> {
  if (refreshInFlight) return refreshInFlight;
  const generation = authGeneration;
  const isNativeDesktop = desktop.isDesktop();
  const refreshToken = getDesktopRefreshToken();
  const refreshBody = isNativeDesktop && refreshToken ? JSON.stringify({ refreshToken }) : "{}";
  refreshInFlight = fetchBounded(`${getApiBase()}/auth/refresh`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Accept": "application/json" },
    credentials: "include",
    body: refreshBody,
    signal: sessionController.signal,
  }, REQUEST_TIMEOUT_MS)
    .then(async (response) => {
      if (generation !== authGeneration || !response.ok) return false;
      if (isNativeDesktop) {
        await persistDesktopTokens(await response.json().catch(() => null) as AuthResponse | null);
      }
      return true;
    })
    .catch(() => false)
    .finally(() => {
      if (generation === authGeneration) refreshInFlight = null;
    });
  return refreshInFlight;
}

async function request<T>(path: string, init: RequestInit = {}, refreshed = false, sessionBound = true): Promise<T> {
  const generation = authGeneration;
  const headers = new Headers(init.headers);
  if (init.body && !(init.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  headers.set("Accept", "application/json");
  const desktopToken = getDesktopAccessToken();
  if (desktopToken && !headers.has("Authorization")) {
    headers.set("Authorization", `Bearer ${desktopToken}`);
  }

  const requestInit: RequestInit = {
    ...init,
    headers,
    credentials: "include",
    ...(sessionBound ? {
      signal: init.signal
        ? AbortSignal.any([init.signal, sessionController.signal])
        : sessionController.signal,
    } : {}),
  };
  const response = await fetchBounded(`${getApiBase()}${path}`, requestInit, path.includes("/uploads/") ? UPLOAD_TIMEOUT_MS : REQUEST_TIMEOUT_MS);
  if (sessionBound && generation !== authGeneration) throw new DOMException("Authentication session changed", "AbortError");

  const isPasswordConfirm = (path === "/users/me" && (init.method || "GET").toUpperCase() === "DELETE")
    || path === "/auth/change-password" || path === "/auth/recovery-codes/regenerate";
  let refreshEligible = !["/auth/login", "/auth/register", "/auth/refresh", "/auth/logout", "/auth/password-reset/request", "/auth/password-reset/confirm"].includes(path);
  if (response.status === 401 && isPasswordConfirm) {
    const peek = await response.clone().json().catch(() => null) as Partial<ApiError> | null;
    if (peek?.code === "INVALID_PASSWORD") refreshEligible = false;
  }
  if (response.status === 401 && !refreshed && refreshEligible) {
    if (await refreshSession()) {
      if (generation !== authGeneration) throw new DOMException("Authentication session changed", "AbortError");
      return request<T>(path, init, true);
    }
    if (generation !== authGeneration) throw new DOMException("Authentication session changed", "AbortError");
    terminalAuthFailure();
  }
  if (response.status === 401 && refreshed && refreshEligible) terminalAuthFailure();

  if (!response.ok) {
    const payload = await response.json().catch(() => ({ message: response.statusText })) as Partial<ApiError>;
    throw new RequestError(response.status, payload);
  }

  if (response.status === 204) {
    await response.arrayBuffer().catch(() => undefined);
    return undefined as T;
  }
  const payload = await response.json() as T;
  return normalizeResourceUrls(payload);
}

const json = (value: unknown) => JSON.stringify(value);
const streamPath = (streamId: Id) => `/streams/${encodeURIComponent(streamId)}`;

export interface AuthCredentials {
  username: string;
  password: string;
  email?: string;
}

export interface MessageSearchResult {
  messages: Message[];
  people: UserSummary[];
  files: Attachment[];
}

export interface LiveKitCredentials {
  url: string;
  token: string;
  canEnd: boolean;
  callId: Id;
  roomName: string;
}

interface AuthResponse {
  accessToken?: string;
  refreshToken?: string;
  expiresIn?: number;
  user: UserSummary;
}

export const api = {
  login(input: AuthCredentials) {
    resetSessionBoundary();
    const deviceName = desktop.isDesktop() ? "Snezhok for Windows" : (navigator.userAgentData?.platform || navigator.platform || "Web browser");
    return runDesktopAuth(
      (platform) => request<AuthResponse>("/auth/login", { method: "POST", body: json({ username: input.username, password: input.password, deviceName, platform }) }),
      (err) => err instanceof RequestError && err.status === 400,
    );
  },

  register(input: AuthCredentials) {
    resetSessionBoundary();
    const deviceName = desktop.isDesktop() ? "Snezhok for Windows" : (navigator.userAgentData?.platform || navigator.platform || "Web browser");
    return runDesktopAuth(
      (platform) => request<AuthResponse>("/auth/register", { method: "POST", body: json({ username: input.username, password: input.password, email: input.email, deviceName, platform }) }),
      (err) => err instanceof RequestError && err.status === 400,
    );
  },

  requestPasswordReset(identifier: string) {
    return request<{ delivery: "email" | "recovery"; expiresInMinutes?: number; hint?: string | null }>("/auth/password-reset/request", {
      method: "POST",
      body: json({ identifier: identifier.trim() }),
    }, false, false);
  },

  confirmPasswordReset(input: { identifier: string; code: string; newPassword: string }) {
    return request<{ success: boolean }>("/auth/password-reset/confirm", {
      method: "POST",
      body: json({ identifier: input.identifier.trim(), code: input.code.trim(), newPassword: input.newPassword }),
    }, false, false);
  },

  changePassword(input: { currentPassword: string; newPassword: string }) {
    return request<{ success: boolean }>("/auth/change-password", {
      method: "POST",
      body: json(input),
    });
  },

  regenerateRecoveryCodes(password: string) {
    return request<{ codes: string[] }>("/auth/recovery-codes/regenerate", {
      method: "POST",
      body: json({ password }),
    });
  },

  me: () => request<{ user: UserSummary }>("/auth/me"),
  async logout(accountId?: string) {
    resetSessionBoundary();
    const tokenForLogout = await clearDesktopTokens(accountId);
    return request<void>("/auth/logout", {
      method: "POST",
      ...(tokenForLogout ? { headers: { Authorization: `Bearer ${tokenForLogout}` } } : {}),
    }, false, false);
  },
  bootstrap: () => request<BootstrapPayload>("/bootstrap"),

  messages(streamKind: "conversation" | "channel", streamId: Id, cursor?: string) {
    void streamKind;
    const query = cursor ? `?before=${encodeURIComponent(cursor)}&limit=50` : "?limit=50";
    return request<CursorPage<Message>>(`${streamPath(streamId)}/messages${query}`);
  },

  sendMessage(
    streamKind: "conversation" | "channel",
    streamId: Id,
    input: { clientId: Id; text: string; kind: MessageKind; replyToId: Id | null; attachmentIds: Id[] },
  ) {
    void streamKind;
    return request<{ message: Message }>(`${streamPath(streamId)}/messages`, {
      method: "POST",
      body: json(input),
    });
  },

  editMessage(messageId: Id, text: string) {
    return request<{ message: Message }>(`/messages/${encodeURIComponent(messageId)}`, {
      method: "PATCH",
      body: json({ text }),
    });
  },

  forwardMessage(messageId: Id, targetStreamId: Id, clientId: Id) {
    return request<{ message: Message }>(`/messages/${encodeURIComponent(messageId)}/forward`, {
      method: "POST",
      body: json({ targetStreamId, clientId }),
    });
  },

  async deleteMessage(messageId: Id, scope: DeleteScope) {
    const path = `/messages/${encodeURIComponent(messageId)}?scope=${scope}`;
    if (scope === "me") {
      const result = await request<{ hidden: { id: Id; streamId: Id } }>(path, { method: "DELETE" });
      if (result?.hidden?.id !== messageId || !idSchema.safeParse(result.hidden.streamId).success) throw new Error("Invalid hidden message response");
      return result;
    }
    const result = await request<{ message: Message }>(path, { method: "DELETE" });
    messageEnvelopeSchema.parse(result);
    return result;
  },

  messageContext(messageId: Id, limit = 1) {
    return request<{ items: Message[] }>(`/messages/${encodeURIComponent(messageId)}/context?limit=${limit}`).then((result) => {
      messageContextSchema.parse(result);
      return result;
    });
  },

  updateConversationPreferences(conversationId: Id, patch: ConversationPreferences) {
    return request<{ conversation: ConversationSummary }>(`/conversations/${encodeURIComponent(conversationId)}/preferences`, {
      method: "PATCH",
      body: json(patch),
    }).then((result) => {
      conversationEnvelopeSchema.parse(result);
      return result;
    });
  },

  react(messageId: Id, emoji: string, reacted: boolean) {
    return request<{ message: Message }>(`/messages/${encodeURIComponent(messageId)}/reactions`, {
      method: "PUT",
      body: json({ emoji, active: !reacted }),
    });
  },

  pin(messageId: Id, pinned: boolean) {
    return request<{ message: Message }>(`/messages/${encodeURIComponent(messageId)}/pin`, {
      method: "PUT",
      body: json({ pinned: !pinned }),
    });
  },

  markRead(streamKind: "conversation" | "channel", streamId: Id, sequence: number) {
    void streamKind;
    return request<void>(`${streamPath(streamId)}/read`, {
      method: "POST",
      body: json({ sequence }),
    });
  },

  searchUsers(query: string, signal?: AbortSignal) {
    const params = new URLSearchParams({ q: query.trim().replace(/^@/, "").slice(0, 64) });
    return request<{ users: UserSummary[] }>(`/users/search?${params}`, signal ? { signal } : {}).then((result) => {
      usersEnvelopeSchema.parse(result);
      return result;
    });
  },

  privacy: {
    get: (signal?: AbortSignal) => request<{ privacy: PrivacySettings }>("/users/me/privacy", signal ? { signal } : {}).then((result) => privacyEnvelopeSchema.parse(result)),
    update: (patch: Partial<PrivacySettings>) => request<{ privacy: PrivacySettings }>("/users/me/privacy", {
      method: "PATCH",
      body: json(patch),
    }).then((result) => privacyEnvelopeSchema.parse(result)),
  },

  search(query: string, options: { streamId?: Id; scope?: "all" | "messages" | "media" | "files" | "links"; signal?: AbortSignal } = {}) {
    const params = new URLSearchParams({ q: query });
    if (options.streamId) params.set("streamId", options.streamId);
    if (options.scope) params.set("scope", options.scope);
    return request<{ users: UserSummary[]; messages: Message[]; files: Attachment[] }>(`/search?${params}`, options.signal ? { signal: options.signal } : {}).then((result) => {
      searchEnvelopeSchema.parse(result);
      return { people: result.users, messages: result.messages, files: result.files };
    });
  },

  pinned(streamKind: "conversation" | "channel", streamId: Id) {
    void streamKind;
    return request<{ messages: Message[] }>(`${streamPath(streamId)}/pins`).then((result) => {
      messagesEnvelopeSchema.parse(result);
      return result;
    });
  },

  createConversation(participantIds: Id[], title?: string) {
    return request<{ conversation: { id: Id } }>("/conversations", {
      method: "POST",
      body: json(title === undefined ? { participantIds } : { participantIds, title }),
    }).then((result) => ({ conversationId: result.conversation.id }));
  },

  createServer(name: string) {
    return request<{ server: { id: Id; name: string }; channel: { id: Id } }>("/servers", {
      method: "POST",
      body: json({ name }),
    }).then((result) => ({ server: result.server, channelId: result.channel.id }));
  },

  createChannel(serverId: Id, input: { name: string; kind: "text" | "voice"; categoryId: Id | null; topic: string }) {
    return request<{ channel: { id: Id } }>(`/servers/${encodeURIComponent(serverId)}/channels`, {
      method: "POST",
      body: json(input),
    });
  },

  sendFriendRequest(username: string) {
    return request<{ entry: FriendEntry }>("/friends/requests", {
      method: "POST",
      body: json({ username }),
    });
  },

  respondFriendRequest(requestId: Id, accept: boolean) {
    return request<{ entry: FriendEntry }>(`/friends/requests/${encodeURIComponent(requestId)}/respond`, {
      method: "POST",
      body: json({ action: accept ? "accept" : "decline" }),
    });
  },

  cancelFriendRequest(requestId: Id) {
    return request<void>(`/friends/requests/${encodeURIComponent(requestId)}`, { method: "DELETE" });
  },

  removeFriend(userId: Id) {
    return request<void>(`/friends/${encodeURIComponent(userId)}`, { method: "DELETE" });
  },

  blockUser(userId: Id) {
    return request<{ entry: FriendEntry }>(`/friends/${encodeURIComponent(userId)}/block`, { method: "POST" });
  },

  unblockUser(userId: Id) {
    return request<void>(`/friends/${encodeURIComponent(userId)}/block`, { method: "DELETE" });
  },

  settings: {
    update(patch: Partial<AppSettings>) {
      return request<{ settings: AppSettings }>("/settings", { method: "PATCH", body: json(patch) });
    },
    sessions: () => request<{ sessions: SessionDevice[] }>("/auth/sessions"),
    revokeOtherSessions: () => request<{ revoked: number }>("/auth/sessions/revoke-others", { method: "POST" }),
    revokeSession: (sessionId: Id) => request<void>(`/auth/sessions/${encodeURIComponent(sessionId)}`, { method: "DELETE" }),
  },

  profile(patch: Partial<Pick<UserSummary, "displayName" | "bio" | "statusText">>) {
    return request<{ user: UserSummary }>("/users/me", { method: "PATCH", body: json(patch) }).then((result) => ({ me: result.user }));
  },

  addProfilePhoto(attachmentId: Id) {
    return request<{ profile: UserProfile }>("/users/me/profile-photos", { method: "POST", body: json({ attachmentId }) });
  },

  deleteAccount(input: { password: string; confirmation: "DELETE" }) {
    return request<{ success: boolean }>("/users/me", { method: "DELETE", body: json(input) });
  },

  serverMembers(serverId: Id) {
    return request<{ members: Array<{ user: UserSummary; role: "owner" | "admin" | "moderator" | "member"; roleIds: Id[]; joinedAt: number }> }>(`/servers/${encodeURIComponent(serverId)}/members`);
  },

  removeServerMember(serverId: Id, userId: Id) {
    return request<void>(`/servers/${encodeURIComponent(serverId)}/members/${encodeURIComponent(userId)}`, { method: "DELETE" });
  },

  upload(input: UploadInput): Promise<Attachment> {
    return uploadChunkedFile(input, {
      request,
      fetchBounded,
      isHttpStatus: (err) => (err instanceof RequestError ? err.status : null),
      timeoutMs: REQUEST_TIMEOUT_MS,
    });
  },

  callToken(streamId: Id, { expectedCallId }: { video: boolean; expectedCallId?: Id }) {
    return request<LiveKitCredentials>("/calls/token", {
      method: "POST",
      body: json({ streamId, expectedCallId }),
    });
  },

  declineCall(callId: Id) {
    return request<{ accepted: boolean }>(`/calls/${encodeURIComponent(callId)}/decline`, { method: "POST" });
  },

  leaveCall(callId: Id) {
    return request<void>(`/calls/${encodeURIComponent(callId)}/leave`, { method: "POST" });
  },

  endCall(callId: Id) {
    return request<void>(`/calls/${encodeURIComponent(callId)}/end`, { method: "POST" });
  },

  vapidKey() {
    return request<{ publicKey: string | null; enabled: boolean }>("/notifications/vapid-key");
  },

  registerPushDevice(input: {
    token: string;
    installationId: string;
    appVersion: string;
    platform: "web" | "windows" | "android";
    provider: "expo" | "fcm" | "webpush" | "rustore";
    webPushSubscription?: { endpoint: string; keys: { p256dh: string; auth: string } };
  }) {
    return request<{ registered: boolean }>("/notifications/devices", { method: "POST", body: json(input) });
  },
};

declare global {
  interface Navigator {
    userAgentData?: { platform?: string };
  }
}
