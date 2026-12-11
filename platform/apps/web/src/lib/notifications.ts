import type { AppSettings, BootstrapPayload, Message } from "@snezhok/contracts";
import type { StreamSelection } from "../state/appContextDomain.js";
import { desktop } from "./desktopBridge.js";
import { translate } from "./i18n.js";

let sharedAudioContext: AudioContext | null = null;
function getAudioContext(): AudioContext | null {
  if (typeof AudioContext === "undefined") return null;
  if (!sharedAudioContext || sharedAudioContext.state === "closed") {
    try { sharedAudioContext = new AudioContext(); } catch { return null; }
  }
  return sharedAudioContext;
}

export function isQuietHours(settings: Partial<AppSettings>, now = new Date()) {
  const { quietHoursStart: start, quietHoursEnd: end, quietHoursDays: days } = settings;
  if (start == null || end == null || start === end) return false;
  const local = new Date(now.getTime() - (settings.quietHoursTimezoneOffsetMinutes ?? 0) * 60_000);
  if (days && !days.includes(local.getUTCDay())) return false;
  const minute = local.getUTCHours() * 60 + local.getUTCMinutes();
  return start < end ? minute >= start && minute < end : minute >= start || minute < end;
}

export function unreadTitle(count: number) {
  return count > 0 ? `(${count}) Снежок` : "Снежок";
}

export function notificationPermission() {
  return typeof Notification === "undefined" ? "unavailable" : Notification.permission;
}

export async function requestNotificationPermission() {
  if (notificationPermission() !== "default") return notificationPermission();
  try { return await Notification.requestPermission(); }
  catch { return notificationPermission(); }
}

export function desktopNotification(tag: string, title: string, body: string | undefined, onOpen: () => void, urgent = false) {
  if (!document.hidden) return undefined;
  if (desktop.isDesktop()) {
    void desktop.notify(title, body ?? "", urgent);
    return undefined;
  }
  if (notificationPermission() !== "granted") return undefined;
  try {
    const notification = new Notification(title, { tag, ...(body ? { body } : {}), silent: true });
    notification.onclick = () => {
      window.focus();
      notification.close();
      onOpen();
    };
    return notification;
  } catch {
    // Some browsers expose Notification but require a service worker.
    return undefined;
  }
}

export function playChime(repeat = false): () => void {
  const audio = getAudioContext();
  if (!audio) return () => undefined;
  const play = () => {
    if (audio.state !== "running") return;
    for (const [index, frequency] of [523.25, 659.25].entries()) {
      const start = audio.currentTime + 0.14 * index;
      const tone = audio.createOscillator();
      const gain = audio.createGain();
      tone.frequency.value = frequency;
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.exponentialRampToValueAtTime(0.035, start + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.32);
      tone.connect(gain).connect(audio.destination);
      tone.start(start);
      tone.stop(start + 0.33);
    }
  };
  void audio.resume().then(play).catch(() => undefined);
  const timer = repeat ? window.setInterval(play, 2400) : null;
  return () => { if (timer !== null) window.clearInterval(timer); };
}

export async function registerServiceWorkerAndWebPush(vapidPublicKey?: string | null): Promise<PushSubscriptionJSON | null> {
  if (desktop.isDesktop() || typeof navigator === "undefined" || !("serviceWorker" in navigator)) return null;
  try {
    const registration = await navigator.serviceWorker.register("./sw.js");
    if (!vapidPublicKey || !("PushManager" in window) || notificationPermission() !== "granted") return null;
    const existing = await registration.pushManager.getSubscription();
    if (existing) return existing.toJSON();
    const keyBytes = Uint8Array.from(atob(vapidPublicKey.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
    const subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes });
    return subscription.toJSON();
  } catch {
    return null;
  }
}

export function notifyMessage(message: Message, data: BootstrapPayload, select: (target: StreamSelection) => void) {
  const { settings } = data;
  if (!document.hidden || message.sender.id === data.me.id || (message.kind === "system" || message.silent) ||
    Date.now() - message.createdAt > 90_000 || settings.messageNotifications === false || isQuietHours(settings)) return;
  const stream = (message.streamKind === "conversation" ? data.conversations : data.channels).find((item) => item.id === message.streamId);
  if (stream && "muted" in stream && stream.muted) return;
  const t = (source: string) => translate(settings.language, source);
  const preview = settings.notificationPreviews !== false;
  desktopNotification(`message:${message.streamId}`, preview ? message.sender.displayName : "Снежок",
    preview ? message.text || t("New attachment") : t("New message"),
    () => select({ kind: message.streamKind, id: message.streamId }));
  if (settings.notificationSound !== false) playChime();
}
