import type { UserSummary } from "@snezhok/contracts";
import { desktop } from "./desktopBridge.js";

const DEFAULT_DESKTOP_ORIGIN = "https://chat.merchedits.xyz";
const DESKTOP_MEDIA_SCHEME_ORIGIN = "http://snezhok-media.localhost";
const explicitBase = import.meta.env.VITE_API_BASE?.replace(/\/$/, "");
const appBase = import.meta.env.BASE_URL.replace(/\/$/, "");

let desktopOrigin: string | null = null;
let desktopAccessToken: string | null = null;
let desktopRefreshToken: string | null = null;

export const API_BASE = explicitBase || `${appBase}/api/v1`;

export function getApiBase(): string {
  if (desktop.isDesktop()) {
    return `${(desktopOrigin || DEFAULT_DESKTOP_ORIGIN).replace(/\/$/, "")}/api/v1`;
  }
  return explicitBase || `${appBase}/api/v1`;
}

function isTauriWebView(): boolean {
  return typeof window !== "undefined" && (window.location.hostname === "tauri.localhost" || window.location.protocol === "tauri:");
}

export function getResourcePrefix(): string {
  if (desktop.isDesktop() && isTauriWebView()) return DESKTOP_MEDIA_SCHEME_ORIGIN;
  return appBase;
}

export function getDesktopAccessToken(): string | null {
  return desktopAccessToken;
}

export function getDesktopRefreshToken(): string | null {
  return desktopRefreshToken;
}

export function getDesktopOrigin(): string | null {
  if (desktop.isDesktop()) return desktopOrigin || DEFAULT_DESKTOP_ORIGIN;
  return desktopOrigin;
}

export function setDesktopOrigin(origin: string): void {
  desktopOrigin = origin.replace(/\/$/, "");
}

export async function hydrateDesktopTransport(): Promise<void> {
  if (!desktop.isDesktop()) return;
  desktopOrigin = DEFAULT_DESKTOP_ORIGIN;
  const [prefs, session] = await Promise.all([
    desktop.getPreferences().catch(() => null),
    desktop.loadVaultSession().catch(() => null),
  ]);
  if (prefs?.serverOrigin) desktopOrigin = prefs.serverOrigin.replace(/\/$/, "");
  if (session) {
    desktopOrigin = session.serverOrigin.replace(/\/$/, "");
    desktopAccessToken = session.accessToken;
    desktopRefreshToken = session.refreshToken;
  }
}

export async function persistDesktopTokens(data: {
  accessToken?: string;
  refreshToken?: string;
  expiresIn?: number;
  user?: UserSummary;
} | null): Promise<void> {
  if (!desktop.isDesktop() || !data?.accessToken || !data?.refreshToken || !data.user) return;
  desktopAccessToken = data.accessToken;
  desktopRefreshToken = data.refreshToken;
  await desktop.saveVaultSession({
    serverOrigin: desktopOrigin || DEFAULT_DESKTOP_ORIGIN,
    userId: data.user.id,
    username: data.user.username,
    accessToken: data.accessToken,
    refreshToken: data.refreshToken,
    expiresAtMs: Date.now() + (data.expiresIn ?? 900) * 1000,
  }).catch(() => undefined);
}

export async function clearDesktopTokens(accountId?: string): Promise<string | null> {
  const tokenForLogout = desktopAccessToken;
  desktopAccessToken = null;
  desktopRefreshToken = null;
  if (desktop.isDesktop()) {
    await desktop.clearVaultSession(accountId).catch(() => undefined);
  }
  return tokenForLogout;
}

async function encodeBody(body: BodyInit | null | undefined): Promise<{ bodyText?: string; bodyBase64?: string }> {
  if (body == null) return {};
  if (typeof body === "string") return { bodyText: body };
  const buf = body instanceof Blob
    ? await body.arrayBuffer()
    : body instanceof ArrayBuffer
      ? body
      : ArrayBuffer.isView(body)
        ? body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength)
        : null;
  if (!buf) return { bodyText: String(body) };
  const bytes = new Uint8Array(buf);
  let binary = "";
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return { bodyBase64: btoa(binary) };
}

/** Routes desktop API calls natively through Rust reqwest to eliminate WebView2 CORS/CORP blocks. */
export async function desktopFetch(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  if (init.signal?.aborted) throw new DOMException("Aborted", "AbortError");
  const headers: Record<string, string> = {};
  new Headers(init.headers).forEach((value, key) => { headers[key] = value; });
  const encoded = await encodeBody(init.body);
  const res = await desktop.httpRequest({
    method: init.method ?? "GET",
    url,
    headers,
    ...encoded,
    timeoutMs,
  });
  if (!res) throw new TypeError("Desktop HTTP transport unavailable");
  if (init.signal?.aborted) throw new DOMException("Aborted", "AbortError");
  const body = res.status === 204 || res.status === 304 ? null : res.bodyText;
  return new Response(body, { status: res.status, headers: res.headers });
}

export function normalizeResourceUrls<T>(value: T): T {
  const prefix = getResourcePrefix();
  if (!prefix) return value;
  return rewriteUrls(value, prefix);
}

function rewriteUrls<T>(value: T, prefix: string): T {
  if (typeof value === "string") {
    if (desktop.isDesktop() && isTauriWebView()) {
      const filesIdx = value.indexOf("/api/v1/files/");
      if (filesIdx >= 0 && !value.startsWith(DESKTOP_MEDIA_SCHEME_ORIGIN)) {
        return `${prefix}${value.slice(filesIdx)}` as T;
      }
      return value;
    }
    if (value.startsWith("/api/")) return `${prefix}${value}` as T;
    return value;
  }
  if (Array.isArray(value)) return value.map((item) => rewriteUrls(item, prefix)) as T;
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, rewriteUrls(item, prefix)])) as T;
  }
  return value;
}

export async function runDesktopAuth<T extends { accessToken?: string; refreshToken?: string; expiresIn?: number; user?: UserSummary }>(
  send: (platform: "web" | "windows" | "android") => Promise<T>,
  isValidation400: (error: unknown) => boolean,
): Promise<T> {
  const isNativeDesktop = desktop.isDesktop();
  let res: T;
  try {
    res = await send(isNativeDesktop ? "windows" : "web");
  } catch (error) {
    if (isNativeDesktop && isValidation400(error)) {
      res = await send("android");
    } else {
      throw error;
    }
  }
  await persistDesktopTokens(res);
  return res;
}
