import { memo, useCallback, useState } from "react";
import { ArrowDown } from "lucide-react";
import type { Attachment, ConversationKind, Id, Message } from "@snezhok/contracts";
import kittenWaveUrl from "../assets/stickers/wave.png";
import { useLanguage, useT } from "../lib/i18n.js";
import { useAppState } from "../state/store.js";
import { useApp } from "../state/AppContext.js";
import { MessageRow } from "./MessageRow.js";
import { useMessageScroll } from "./useMessageScroll.js";
import { EmptyState, IconButton, Spinner, formatDay } from "./ui.js";

const EMPTY_GAPS: Id[] = [];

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
  const { messages, loadingMessages, hasOlderMessages, loadOlder, findMessage, online, verified, retryHistory } = useApp(
    "messages", "loadingMessages", "hasOlderMessages", "loadOlder", "findMessage", "online", "verified", "retryHistory",
  );
  const failed = useAppState(({ selection, historyFailed }) => selection && historyFailed[`${selection.kind}:${selection.id}`]);
  const gapIds = useAppState(({ selection, historyGapsByStream }) => selection ? historyGapsByStream[`${selection.kind}:${selection.id}`] ?? EMPTY_GAPS : EMPTY_GAPS);
  const unread = useAppState(({ bootstrap, selection }) => bootstrap?.conversations.find((chat) => chat.id === selection?.id)?.unreadCount ?? 0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selectMessage = useCallback((id: string) => setSelectedId((current) => current === id ? null : id), []);

  const {
    listRef, virtualizer, awayFromBottom, highlightedId,
    syncScroll, cancelManualInterruption, goToLatest, handleImageLoad, requestOlder,
  } = useMessageScroll({
    covered, jump, messages, hasOlderMessages, loadingMessages, loadOlder, findMessage, retryHistory, hasHistoryGaps: gapIds.length > 0,
  });

  return (
    <div className="transcript">
      <div
        ref={listRef}
        onScroll={(event) => syncScroll(event.currentTarget, true)}
        onWheel={cancelManualInterruption}
        onTouchStart={cancelManualInterruption}
        onPointerDown={cancelManualInterruption}
        onLoadCapture={(event) => handleImageLoad(event.target)}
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
          {hasOlderMessages && <button className="load-older" onClick={requestOlder} disabled={loadingMessages}>{loadingMessages ? <Spinner label={t("Loading older messages")} /> : t("Load older messages")}</button>}
          {virtualizer.getVirtualItems().map(({ index, key, start }) => {
            const message = messages[index]!;
            const previous = messages[index - 1];
            const newDay = previous ? new Date(previous.createdAt).toDateString() !== new Date(message.createdAt).toDateString() : !hasOlderMessages;
            const showGap = Boolean(previous && gapIds.includes(message.id));
            const next = messages[index + 1];
            const grouped = Boolean(previous && !showGap && sameGroup(previous, message));
            const groupContinues = Boolean(next && !gapIds.includes(next.id) && sameGroup(message, next));
            return (
              <div key={key} data-index={index} ref={virtualizer.measureElement} className={`virtual-message ${grouped ? "is-grouped" : ""} ${highlightedId === message.id ? "is-highlighted" : ""}`} style={{ transform: `translateY(${start}px)` }}>
                {showGap && <div className="history-gap" role="status"><span>{t("Some earlier messages are hidden")}</span><button type="button" className="text-button" onClick={goToLatest}>{t("Return to latest")}</button></div>}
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
        onClick={goToLatest}><ArrowDown />{unread > 0 && <span aria-hidden="true" className="latest-count">{unread > 99 ? "99+" : unread}</span>}</IconButton>
    </div>
  );
});
