import { translate, useT, type Language } from "../lib/i18n.js";
import { useEffect, useRef, type ComponentPropsWithRef, type CSSProperties, type PropsWithChildren, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Bookmark, CloudOff, RefreshCw, X } from "lucide-react";
import type { ConversationSummary, Presence, UserSummary } from "@snezhok/contracts";

const AVATAR_TONES = ["peach", "mint", "blue"] as const;
type AvatarTone = (typeof AVATAR_TONES)[number];

function avatarTone(seed: string): AvatarTone {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  return AVATAR_TONES[hash % AVATAR_TONES.length]!;
}

function contrastInk(hex: string): string {
  const clean = hex.replace("#", "");
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return "#FFFFFF";
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return lum > 0.56 ? "#251D30" : "#FFFFFF";
}

export function Avatar({ user, name, url, color, size = 40, presence }: {
  user?: UserSummary | undefined;
  name?: string | undefined;
  url?: string | null | undefined;
  color?: string | undefined;
  size?: number;
  presence?: Presence | undefined;
}) {
  const t = useT();
  const label = user?.displayName || name || t("Unknown");
  const image = user?.avatarUrl || url;
  const tone = avatarTone(user?.id || user?.username || label);
  const style: CSSProperties = { width: size, height: size };
  if (color && !user) {
    style.background = color;
    style.color = contrastInk(color);
  }
  return (
    <span className="avatar" data-avatar-tone={color && !user ? undefined : tone} style={style} aria-label={label}>
      {image ? <img src={image} alt="" /> : label.trim().split(/\s+/u, 2).map((word) => Array.from(word)[0]).join("").toUpperCase() || "?"}
      {presence && presence !== "offline" && <i className={`presence presence-${presence}`} aria-label={t(presence)} />}
    </span>
  );
}

export function conversationTitle(conversation: ConversationSummary, t: ReturnType<typeof useT>) {
  return conversation.saved ? t("Saved Messages") : conversation.title;
}

export function ConversationAvatar({ saved, ...avatar }: Parameters<typeof Avatar>[0] & { saved?: boolean | undefined }) {
  if (!saved) return <Avatar {...avatar} />;
  return <span className="avatar saved-avatar" style={{ width: avatar.size, height: avatar.size }} aria-hidden="true"><Bookmark /></span>;
}

export function ConnectionNotice({ online, socketConnected }: { online: boolean; socketConnected: boolean }) {
  const t = useT();
  if (!online) {
    return (
      <div className="connection-notice is-offline" role="status">
        <CloudOff aria-hidden="true" />
        <span>{t("Offline. Text messages will send when you reconnect.")}</span>
      </div>
    );
  }
  if (!socketConnected) {
    return (
      <div className="connection-notice is-reconnecting" role="status">
        <RefreshCw className="spin" aria-hidden="true" />
        <span>{t("Reconnecting...")}</span>
      </div>
    );
  }
  return null;
}

export function IconButton({ label, active, className = "", ...props }: ComponentPropsWithRef<"button"> & { label: string; active?: boolean }) {
  return (
    <button
      type="button"
      className={`icon-button ${active ? "is-active" : ""} ${className}`}
      aria-label={label}
      title={label}
      aria-pressed={active}
      {...props}
    />
  );
}

export function Dialog({ title, onClose, children, className = "" }: PropsWithChildren<{ title: string; onClose: () => void; className?: string }>) {
  const t = useT();
  const backdropRef = useRef<HTMLDivElement>(null);
  const ref = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    if (!ref.current?.contains(document.activeElement)) ref.current?.focus();
    const onWindowKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const backdrops = document.querySelectorAll(".dialog-backdrop");
      if (backdropRef.current && backdrops[backdrops.length - 1] !== backdropRef.current) return;
      event.preventDefault();
      event.stopPropagation();
      closeRef.current();
    };
    window.addEventListener("keydown", onWindowKeyDown);
    return () => {
      window.removeEventListener("keydown", onWindowKeyDown);
      previous?.focus();
    };
  }, []);

  return createPortal(
    <div ref={backdropRef} className="dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div ref={ref} className={`dialog ${className}`} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          event.preventDefault();
          closeRef.current();
        }
        if (event.key !== "Tab") return;
        const controls = [...event.currentTarget.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href]")].filter((element) => element.tabIndex >= 0 && element.getClientRects().length);
        const first = controls[0], last = controls.at(-1);
        if (event.shiftKey && (document.activeElement === first || document.activeElement === event.currentTarget)) {
          event.preventDefault(); last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault(); first?.focus();
        }
      }}>
        <header className="dialog-header">
          <h2>{title}</h2>
          <IconButton label={t("Close")} onClick={onClose}><X /></IconButton>
        </header>
        {children}
      </div>
    </div>,
    document.body,
  );
}

export function ConfirmDialog({ title, body, confirmLabel, destructive = false, onCancel, onConfirm }: { title: string; body: string; confirmLabel: string; destructive?: boolean; onCancel: () => void; onConfirm: () => void }) {
  const t = useT();
  return <Dialog title={title} onClose={onCancel} className="confirm-dialog"><p>{body}</p><div className="dialog-actions"><button className="button button-secondary" onClick={onCancel}>{t("Cancel")}</button><button className={`button ${destructive ? "button-danger" : "button-primary"}`} onClick={onConfirm}>{confirmLabel}</button></div></Dialog>;
}

export function EmptyState({ icon, illustration, title, text, action }: { icon?: ReactNode; illustration?: ReactNode; title?: string; text: string; action?: ReactNode }) {
  return (
    <div className="empty-state">
      {illustration ? illustration : icon ? <span aria-hidden="true">{icon}</span> : null}
      {title && <strong className="empty-title">{title}</strong>}
      <p>{text}</p>
      {action}
    </div>
  );
}

export function Spinner({ label }: { label?: string }) {
  const t = useT();
  return <span className="spinner" role="status"><i /> <span className="sr-only">{label ?? t("Loading")}</span></span>;
}

export function Toggle({ checked, onChange, label, disabled = false }: { checked: boolean; onChange: (checked: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button type="button" role="switch" disabled={disabled} aria-checked={checked} aria-label={label} className={`toggle ${checked ? "is-on" : ""}`} onClick={() => onChange(!checked)}>
      <i />
    </button>
  );
}

const timeFormatters = new Map<string, Intl.DateTimeFormat>();
const dayFormatters = new Map<string, Intl.DateTimeFormat>();
const dayYearFormatters = new Map<string, Intl.DateTimeFormat>();

export function formatTime(timestamp: number, language?: Language) {
  const key = language ?? "default";
  let fmt = timeFormatters.get(key);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat(language, { hour: "2-digit", minute: "2-digit" });
    timeFormatters.set(key, fmt);
  }
  return fmt.format(timestamp);
}

export function formatDay(timestamp: number, language?: Language) {
  const date = new Date(timestamp);
  const now = new Date();
  if (date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth() && date.getDate() === now.getDate()) {
    return translate(language ?? "en", "Today");
  }
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (date.getFullYear() === yesterday.getFullYear() && date.getMonth() === yesterday.getMonth() && date.getDate() === yesterday.getDate()) {
    return translate(language ?? "en", "Yesterday");
  }
  const key = language ?? "default";
  if (date.getFullYear() === now.getFullYear()) {
    let fmt = dayFormatters.get(key);
    if (!fmt) {
      fmt = new Intl.DateTimeFormat(language, { month: "short", day: "numeric" });
      dayFormatters.set(key, fmt);
    }
    return fmt.format(date);
  }
  let fmt = dayYearFormatters.get(key);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat(language, { month: "short", day: "numeric", year: "numeric" });
    dayYearFormatters.set(key, fmt);
  }
  return fmt.format(date);
}
