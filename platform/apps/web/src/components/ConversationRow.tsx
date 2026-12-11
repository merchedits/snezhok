import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { BellOff, Check, CheckCheck, Pin } from "lucide-react";
import type { ConversationSummary, Id } from "@snezhok/contracts";
import { useLanguage, useT } from "../lib/i18n.js";
import { hasRead, useAppState } from "../state/store.js";
import { ConversationPreferences } from "./ConversationPreferences.js";
import { MessagePreviewText } from "./MessagePreviewText.js";
import { useDismissPopover } from "./useDismissPopover.js";
import { ConversationAvatar, conversationTitle, formatTime } from "./ui.js";

export const ConversationRow = memo(function ConversationRow({ conversation, meId, selected, selectStream }: {
  conversation: ConversationSummary;
  meId: Id;
  selected: boolean;
  selectStream: (selection: { kind: "conversation"; id: Id }) => void;
}) {
  const t = useT();
  const language = useLanguage();
  const anchor = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const longPressTimer = useRef<number | null>(null);
  const touchOrigin = useRef<{ x: number; y: number } | null>(null);
  const suppressNextClick = useRef(false);
  const [menuPos, setMenuPos] = useState<{ x: number; y: number } | null>(null);
  const menuOpen = menuPos !== null;
  const closeMenu = useCallback(() => setMenuPos(null), []);
  useDismissPopover(anchor, menuOpen, closeMenu);

  const clearLongPress = useCallback(() => {
    if (longPressTimer.current !== null) {
      window.clearTimeout(longPressTimer.current);
      longPressTimer.current = null;
    }
    touchOrigin.current = null;
  }, []);

  useEffect(() => clearLongPress, [clearLongPress]);

  useLayoutEffect(() => {
    if (!menuPos || !menu.current) return;
    const panel = menu.current;
    const width = panel.offsetWidth || 230;
    const height = panel.offsetHeight || 148;
    const hasPoint = menuPos.x > 0 || menuPos.y > 0;
    const rowBounds = anchor.current?.getBoundingClientRect();
    const rawX = hasPoint ? menuPos.x : (rowBounds ? rowBounds.right - width : 16);
    const rawY = hasPoint ? menuPos.y : (rowBounds ? rowBounds.bottom + 4 : 16);
    const left = Math.max(8, Math.min(rawX, window.innerWidth - width - 8));
    const minTop = document.documentElement.classList.contains("has-desktop-titlebar") ? 42 : 8;
    const top = Math.max(minTop, Math.min(rawY, window.innerHeight - height - 8));
    panel.style.left = `${left}px`;
    panel.style.top = `${top}px`;
    panel.querySelector("button")?.focus({ preventScroll: true });
    window.addEventListener("resize", closeMenu);
    const list = anchor.current?.closest(".chat-list");
    list?.addEventListener("scroll", closeMenu);
    return () => {
      window.removeEventListener("resize", closeMenu);
      list?.removeEventListener("scroll", closeMenu);
    };
  }, [closeMenu, menuPos]);

  const title = conversationTitle(conversation, t);
  const preview = conversation.lastMessage;
  const sent = preview?.senderId === meId && !conversation.saved;
  const read = useAppState((state) => {
    if (!sent || !preview) return false;
    const messages = state.messagesByStream[`conversation:${conversation.id}`];
    const message = messages?.at(-1);
    return message !== undefined && message.id === preview.id && hasRead(state, message);
  });
  const other = conversation.kind === "direct" ? conversation.participants.find((user) => user.id !== meId) : undefined;
  return (
    <div
      className={`chat-row-shell ${menuOpen ? "has-open-menu" : ""}`}
      ref={anchor}
      onContextMenu={(event) => {
        if (conversation.saved) return;
        event.preventDefault();
        setMenuPos({ x: event.clientX, y: event.clientY });
      }}
    >
      <button
        type="button"
        className={`chat-row ${selected ? "is-selected" : ""} ${conversation.muted ? "is-muted" : ""}`}
        aria-current={selected ? "true" : undefined}
        onClick={() => {
          if (suppressNextClick.current) {
            suppressNextClick.current = false;
            return;
          }
          selectStream({ kind: "conversation", id: conversation.id });
        }}
        onKeyDown={(event) => {
          if (conversation.saved) return;
          if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
            event.preventDefault();
            setMenuPos({ x: 0, y: 0 });
          }
        }}
        onTouchStart={(event) => {
          if (conversation.saved || event.touches.length !== 1) return;
          const touch = event.touches[0]!;
          touchOrigin.current = { x: touch.clientX, y: touch.clientY };
          clearLongPress();
          const x = touch.clientX;
          const y = touch.clientY;
          longPressTimer.current = window.setTimeout(() => {
            longPressTimer.current = null;
            suppressNextClick.current = true;
            setMenuPos({ x, y });
          }, 480);
        }}
        onTouchMove={(event) => {
          const origin = touchOrigin.current;
          const touch = event.touches[0];
          if (!origin || !touch) return;
          if (Math.hypot(touch.clientX - origin.x, touch.clientY - origin.y) > 10) clearLongPress();
        }}
        onTouchEnd={clearLongPress}
        onTouchCancel={clearLongPress}
      >
        <ConversationAvatar saved={conversation.saved} user={other} name={title} url={conversation.avatarUrl} size={54} presence={other?.presence} />
        <span className="row-copy">
          <span className="chat-row-line">
            <strong className="chat-row-title"><span>{title}</span>{conversation.muted && <BellOff aria-label={t("Muted chat")} />}</strong>
            <span className="row-meta">
              {sent && (read ? <CheckCheck aria-label={t("Read")} /> : <Check aria-label={t("Sent")} />)}
              {preview?.createdAt !== undefined && <time>{formatTime(preview.createdAt, language)}</time>}
            </span>
          </span>
          <span className="chat-row-line">
            <small>{preview ? <>
              {sent && t("You: ")}
              {preview.kind === "media" && !preview.text.trim()
                ? <MessagePreviewText preview={preview} streamKey={`conversation:${conversation.id}`} />
                : preview.text || t(preview.kind)}
            </> : t("No messages yet.")}</small>
            <span className="row-meta">
              {conversation.pinned && <Pin aria-label={t("Pinned chat")} />}
              {conversation.unreadCount > 0 && <span className="badge" aria-label={t("Unread: {count}", { count: conversation.unreadCount })}>
                {conversation.unreadCount > 99 ? "99+" : conversation.unreadCount}
              </span>}
            </span>
          </span>
        </span>
      </button>
      {menuOpen && <div className="header-more-menu chat-row-menu" ref={menu} role="group" aria-label={t("Chat preferences")}>
        <ConversationPreferences conversation={conversation} onChoose={() => {
          closeMenu();
          anchor.current?.querySelector("button")?.focus({ preventScroll: true });
        }} />
      </div>}
    </div>
  );
});
