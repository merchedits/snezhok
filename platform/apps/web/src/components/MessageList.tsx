import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { ArrowDown } from "lucide-react";
import type { Attachment, ConversationKind, Message } from "@snezhok/contracts";
import kittenWaveUrl from "../assets/stickers/wave.png";
import { useLanguage, useT } from "../lib/i18n.js";
import { useAppState } from "../state/store.js";
import { useApp } from "../state/AppContext.js";
import { useVisibleRead } from "../state/useVisibleRead.js";
import { MessageRow } from "./MessageRow.js";
import { EmptyState, IconButton, Spinner, formatDay } from "./ui.js";

function sameGroup(first: Message, second: Message) {
  return first.kind !== "system" && second.kind !== "system" && first.sender.id === second.sender.id
    && Math.abs(first.createdAt - second.createdAt) <= 300_000
    && new Date(first.createdAt).toDateString() === new Date(second.createdAt).toDateString();
}

export const MessageList = memo(function MessageList({ covered, serverMode, conversationKind, jump, onJump, onImage }: {
  covered: boolean;
  serverMode: boolean;
  conversationKind?: ConversationKind | undefined;
  jump: { id: string } | null;
  onJump: (id: string) => void;
  onImage: (attachment: Attachment) => void;
}) {
  const t = useT();
  const language = useLanguage();
  const { messages, loadingMessages, hasOlderMessages, loadOlder, findMessage, announce, me } = useApp(
    "messages", "loadingMessages", "hasOlderMessages", "loadOlder", "findMessage", "announce", "me",
  );
  const { online, verified, retryHistory } = useApp("online", "verified", "retryHistory");
  const failed = useAppState(({ selection, historyFailed }) => selection && historyFailed[`${selection.kind}:${selection.id}`]);
  const reduceMotion = useAppState((state) => Boolean(state.bootstrap?.settings.reducedMotion));
  const listRef = useRef<HTMLDivElement>(null);
  const started = useRef(false);
  const jumping = useRef(false);
  const pinnedToBottomRef = useRef(true);
  const lastLatestKeyRef = useRef<string | null>(null);
  const requestedCursor = useRef<string | null>(null);
  const cursor = useAppState((state) => state.selection && state.cursors[`${state.selection.kind}:${state.selection.id}`]);
  const [awayFromBottom, setAwayFromBottom] = useState(false);
  const unread = useAppState(({ bootstrap, selection }) => bootstrap?.conversations.find((chat) => chat.id === selection?.id)?.unreadCount ?? 0);
  const [resolvedJump, setResolvedJump] = useState<typeof jump>(null);
  useVisibleRead(messages, !covered && !awayFromBottom && (!jump || resolvedJump === jump));
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const selectMessage = useCallback((id: string) => setSelectedId((current) => current === id ? null : id), []);
  const getItemKey = useCallback((index: number) => messages[index]!.clientId ?? messages[index]!.id, [messages]);
  const virtualizer = useVirtualizer({
    count: messages.length,
    getScrollElement: () => listRef.current,
    getItemKey,
    estimateSize: (index) => messages[index]?.attachments.length ? 220 : 75,
    paddingStart: hasOlderMessages ? 52 : 0,
    overscan: 6,
    anchorTo: "end",
    followOnAppend: false,
    scrollEndThreshold: 24,
  });
  const totalSize = virtualizer.getTotalSize();
  const latestMessage = messages.at(-1);
  const latestKey = latestMessage ? (latestMessage.clientId ?? latestMessage.id) : null;

  useLayoutEffect(() => {
    if (messages.length === 0) return;
    if (!started.current) {
      started.current = true;
      pinnedToBottomRef.current = true;
      lastLatestKeyRef.current = latestKey;
      virtualizer.scrollToEnd();
      return;
    }
    if (latestKey && latestKey !== lastLatestKeyRef.current) {
      lastLatestKeyRef.current = latestKey;
      const isMine = Boolean(me && latestMessage?.sender.id === me.id);
      if (isMine || pinnedToBottomRef.current) {
        pinnedToBottomRef.current = true;
        setAwayFromBottom(false);
        virtualizer.scrollToEnd();
      }
    }
  }, [latestKey, latestMessage?.sender.id, me, messages.length, virtualizer]);

  useEffect(() => {
    if (!jump) { setHighlightedId(null); return; }
    let active = true;
    jumping.current = true;
    pinnedToBottomRef.current = false;
    let highlight: number | undefined;
    void findMessage(jump.id, () => active).then((index) => {
      if (!active) return;
      jumping.current = false;
      if (index < 0) { setResolvedJump(jump); pinnedToBottomRef.current = !awayFromBottom; announce(t("Message unavailable.")); return; }
      virtualizer.scrollToIndex(index, { align: "center", behavior: reduceMotion || matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      const list = listRef.current;
      const atEnd = list && (index === messages.length - 1 || list.scrollHeight <= list.clientHeight);
      pinnedToBottomRef.current = Boolean(atEnd);
      setAwayFromBottom(!atEnd);
      setResolvedJump(jump);
      setHighlightedId(jump.id);
      highlight = window.setTimeout(() => setHighlightedId(null), 1600);
    });
    return () => { active = false; jumping.current = false; window.clearTimeout(highlight); };
  }, [announce, findMessage, jump, reduceMotion, t, virtualizer]);

  const syncScroll = (element: HTMLDivElement, autoLoad: boolean) => {
    const gap = element.scrollHeight - element.clientHeight - element.scrollTop;
    const away = gap > 24;
    if (!jumping.current) {
      pinnedToBottomRef.current = !away;
      setAwayFromBottom(away);
    }
    if (element.scrollTop >= 160) requestedCursor.current = null;
    else if (autoLoad && !jumping.current && started.current && cursor && requestedCursor.current !== cursor && !loadingMessages) {
      requestedCursor.current = cursor;
      void loadOlder();
    }
  };

  useLayoutEffect(() => {
    if (pinnedToBottomRef.current && !jumping.current && started.current) {
      virtualizer.scrollToEnd();
      setAwayFromBottom(false);
    } else if (listRef.current) {
      syncScroll(listRef.current, false);
    }
  }, [totalSize, virtualizer, virtualizer.scrollRect?.height]);

  return (
    <div className="transcript">
      <div
        ref={listRef}
        onScroll={(event) => syncScroll(event.currentTarget, true)}
        onLoadCapture={(event) => {
          if (event.target instanceof HTMLImageElement && pinnedToBottomRef.current && !jumping.current) {
            virtualizer.scrollToEnd();
            setAwayFromBottom(false);
          }
        }}
        className={`message-list ${serverMode ? "server-message-list" : "bubble-message-list"}`}
        tabIndex={-1}
        role="log"
        aria-label={t("Message history")}
      >
        {messages.length === 0 && (loadingMessages || (online && !verified) ? <div className="message-loading"><Spinner label={t("Loading messages")} /></div>
          : failed || !online ? <div className="message-loading" role="status">
            <span>{t(online ? "Could not load messages." : "Connect to load messages.")}</span>
            {online && <button type="button" className="button button-secondary" onClick={() => void retryHistory()}>{t("Retry")}</button>}
          </div>
          : <EmptyState illustration={<img className="empty-illustration" src={kittenWaveUrl} alt="" width={104} height={104} />} title={t("Start the conversation")} text={t("Send a message.")} />)}
        <div className="virtual-history" style={{ height: virtualizer.getTotalSize() }}>
          {hasOlderMessages && <button className="load-older" onClick={() => { requestedCursor.current = cursor ?? null; void loadOlder(); }} disabled={loadingMessages}>{loadingMessages ? <Spinner label={t("Loading older messages")} /> : t("Load older messages")}</button>}
          {virtualizer.getVirtualItems().map(({ index, key, start }) => {
            const message = messages[index]!;
            const previous = messages[index - 1];
            const newDay = previous ? new Date(previous.createdAt).toDateString() !== new Date(message.createdAt).toDateString() : !hasOlderMessages;
            const next = messages[index + 1];
            const grouped = Boolean(previous && sameGroup(previous, message));
            const groupContinues = Boolean(next && sameGroup(message, next));
            return (
              <div key={key} data-index={index} ref={virtualizer.measureElement} className={`virtual-message ${grouped ? "is-grouped" : ""} ${highlightedId === message.id ? "is-highlighted" : ""}`} style={{ transform: `translateY(${start}px)` }}>
                {newDay && <div className="date-separator"><span>{formatDay(message.createdAt, language)}</span></div>}
                <MessageRow message={message} serverMode={serverMode} conversationKind={conversationKind} grouped={grouped} groupContinues={groupContinues} selected={selectedId === message.id} onSelected={selectMessage} onJump={onJump} onImage={onImage} />
              </div>
            );
          })}
        </div>
      </div>
      {failed && online && messages.length > 0 && <button type="button" className="button button-secondary history-retry"
        disabled={loadingMessages} onClick={() => void retryHistory()}>{t(loadingMessages ? "Loading messages" : "Refresh messages")}</button>}
      <IconButton label={unread ? t("Go to latest, {count} unread", { count: unread }) : t("Scroll to latest message")} className={`scroll-to-bottom ${awayFromBottom ? "is-visible" : ""}`}
        tabIndex={awayFromBottom ? 0 : -1} aria-hidden={!awayFromBottom}
        onClick={() => {
          const list = listRef.current;
          if (list && list.scrollHeight - list.clientHeight - list.scrollTop <= 24) {
            pinnedToBottomRef.current = true;
            setAwayFromBottom(false);
          }
          list?.focus({ preventScroll: true });
          virtualizer.scrollToEnd({ behavior: reduceMotion || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
        }}><ArrowDown />{unread > 0 && <span aria-hidden="true" className="latest-count">{unread > 99 ? "99+" : unread}</span>}</IconButton>
    </div>
  );
});

