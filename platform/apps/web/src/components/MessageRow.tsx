import { memo, useRef, useState } from "react";
import {
  Check, CheckCheck, CircleAlert, Clock3, Copy, Forward, Hash, MessageCircleReply,
  Pencil, Pin, SmilePlus, Trash2,
} from "lucide-react";
import type { Attachment, ConversationKind, Message, MessagePreview, ReactionSummary } from "@snezhok/contracts";
import { matchSticker } from "../lib/stickers.js";
import { api, type DeleteScope } from "../lib/api.js";
import { errorCopy, useLanguage, useT } from "../lib/i18n.js";
import { useApp } from "../state/AppContext.js";
import { useMessageActions } from "../state/messageContexts.js";
import { useAppState, hasRead } from "../state/store.js";
import { AttachmentGrid } from "./MessageAttachments.js";
import { MessagePreviewText } from "./MessagePreviewText.js";
import { RichText } from "./RichText.js";
import { useDismissPopover } from "./useDismissPopover.js";
import { Avatar, ConversationAvatar, conversationTitle, ConfirmDialog, Dialog, IconButton, formatTime } from "./ui.js";

export const MessageRow = memo(function MessageRow({ message, serverMode, conversationKind, grouped, groupContinues, selected, onSelected, onJump, onImage }: { message: Message; serverMode: boolean; conversationKind?: ConversationKind | undefined; grouped: boolean; groupContinues?: boolean; selected: boolean; onSelected: (id: string) => void; onJump: (id: string) => void; onImage: (attachment: Attachment) => void }) {
  const t = useT();
  const app = useMessageActions();
  const mine = useAppState((state) => message.sender.id === state.bootstrap?.me.id);
  const language = useLanguage();
  const queued = useAppState((state) => Boolean(message.pending && !state.online));
  const read = useAppState((state) => mine && hasRead(state, message));
  const deleted = Boolean(message.deletedAt);
  const sticker = matchSticker(message);
  const groupIdentity = !mine && conversationKind === "group";
  const committed = !message.pending && !message.failed && !deleted;
  const canEdit = mine && committed && Boolean(message.text.trim());

  if (message.kind === "system") return <div className="system-message">{message.text}</div>;

  const visualMedia = !deleted && !sticker && message.kind === "media" && message.attachments.length > 0
    && message.attachments.every((attachment) => attachment.kind === "image" || attachment.kind === "video");
  const mediaOnly = visualMedia && !message.text && !message.replyTo && !message.forwardedFrom;
  const captionedMedia = visualMedia && Boolean(message.text) && !message.replyTo && !message.forwardedFrom;
  const overlay = Boolean(sticker || mediaOnly);
  const inlineText = !serverMode && !deleted && Boolean(message.text) && !sticker;
  const video = mediaOnly && message.attachments.at(-1)?.kind === "video";

  const meta = <span className={`message-meta ${overlay && !serverMode ? "is-overlay" : ""} ${video && !serverMode ? "over-video" : ""}`}>
    {message.editedAt && <span className="message-edited">{t("edited")}</span>}
    <time>{formatTime(message.createdAt, language)}</time>
    {message.pending && <span className="delivery-pending" aria-label={t(queued ? "Waiting for connection" : "Sending")} title={t(queued ? "Waiting for connection" : "Sending")}><Clock3 aria-hidden="true" /></span>}
    {!message.pending && !message.failed && mine && <span className="delivery-sent">
      {read ? <CheckCheck aria-label={t("Read")} /> : <Check aria-label={t("Sent")} />}
    </span>}
  </span>;

  const failed = message.failed && <div className="message-failed-bar">
    <span className="delivery-failure"><CircleAlert aria-hidden="true" />{t("Not sent")}</span>
    <button type="button" className="retry-button" onClick={() => void app.retryMessage(message)}>{t("Retry")}</button>
  </div>;
  const attachments = !deleted && (sticker
    ? <img className="message-sticker" src={sticker.url} width={136} height={136} alt={t("Sticker: {label}", { label: sticker.label[language] })} />
    : message.attachments.length > 0 && <AttachmentGrid attachments={message.attachments} kind={message.kind} onImage={onImage} />);
  const bubbleContent = <>
    {message.forwardedFrom && <div className="forwarded-label">{t("Forwarded from {name}", { name: message.forwardedFrom.senderName })}</div>}
    {message.replyTo && <ReplyReference preview={message.replyTo} streamKey={`${message.streamKind}:${message.streamId}`} onJump={onJump} />}
    {!serverMode && captionedMedia && attachments}
    {deleted ? <p className="deleted-message">{t("Message deleted")}</p> : message.text && <div className="message-text"><RichText text={message.text} />{inlineText && meta}</div>}
    {(serverMode || !captionedMedia) && attachments}
    {!serverMode && !inlineText && meta}
  </>;

  const reactions = !deleted && message.reactions.length > 0 ? (
    <div className="reaction-row">
      {message.reactions.map((reaction) => <Reaction key={reaction.emoji} message={message} reaction={reaction} />)}
    </div>
  ) : null;

  const quickReply = (event: React.MouseEvent) => {
    if (!committed || (event.target as Element).closest("button, a, input, textarea, select, img, audio, video, [contenteditable]")) return;
    app.setEditing(null);
    app.setReplyingTo(message);
  };

  const placeActions = (event: React.SyntheticEvent<HTMLElement>) => {
    const row = event.currentTarget;
    const viewport = row.closest(".message-list")?.getBoundingClientRect();
    if (!viewport) return;
    const bounds = row.getBoundingClientRect();
    row.classList.toggle("actions-below", bounds.top - viewport.top < 40 && viewport.bottom - bounds.bottom >= 40);
  };
  return (
    <article onMouseEnter={placeActions} onFocus={placeActions} tabIndex={committed ? 0 : undefined} className={`${serverMode ? "channel-message" : "bubble-row"} ${mine ? "is-mine" : ""} ${grouped ? "is-grouped" : ""} ${groupContinues ? "group-continues" : ""} ${selected ? "is-selected" : ""} ${message.failed ? "is-failed" : ""}`} onContextMenu={(event) => {
      if (!committed || (event.target as Element).closest("a, audio, video, input, textarea")) return;
      event.preventDefault();
      placeActions(event);
      onSelected(message.id);
    }}>
      {serverMode ? <>
        {!grouped ? <Avatar user={message.sender} size={40} /> : <time className="grouped-time">{formatTime(message.createdAt, language)}</time>}
        <div className="channel-message-body">{!grouped && <div className="author-line"><strong>{message.sender.displayName}</strong><time>{formatTime(message.createdAt, language)}</time></div>}<div onDoubleClick={quickReply}>{bubbleContent}</div>{reactions}{meta}{failed}</div>
      </> : <>
        {groupIdentity && (grouped ? <span className="group-avatar-spacer" aria-hidden="true" /> : <Avatar user={message.sender} size={32} />)}
        <div className="bubble-wrap">
          {groupIdentity && !grouped && <span className="bubble-author">{message.sender.displayName}</span>}
          <div className={sticker ? "sticker-content" : `message-bubble ${mediaOnly ? "is-media-only" : captionedMedia ? "has-media-caption" : ""}`} onDoubleClick={quickReply}>{bubbleContent}</div>
          {reactions}
          {failed}
        </div>
      </>}
      {committed && <MessageActions message={message} canEdit={canEdit} canDeleteForEveryone={mine || conversationKind === "direct"} visible={selected} onClose={() => { if (selected) onSelected(message.id); }} />}
    </article>
  );
});

const QUICK_REACTIONS = ["👍", "❤️", "😂", "🔥", "😮", "😢"];

function MessageActions({ message, canEdit, canDeleteForEveryone, visible, onClose }: {
  message: Message;
  canEdit: boolean;
  canDeleteForEveryone: boolean;
  visible: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const app = useMessageActions();
  const anchor = useRef<HTMLDivElement>(null);
  const [popover, setPopover] = useState<"reactions" | "delete" | null>(null);
  const [opensUp, setOpensUp] = useState(false);
  const [forwardOpen, setForwardOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<DeleteScope | null>(null);
  const close = () => { setPopover(null); onClose(); };
  const togglePopover = (next: "reactions" | "delete") => {
    if (popover === next) { setPopover(null); return; }
    const rect = anchor.current?.getBoundingClientRect();
    setOpensUp(Boolean(rect && rect.bottom + 120 > (anchor.current?.closest(".message-list")?.getBoundingClientRect().bottom ?? window.innerHeight)));
    setPopover(next);
  };
  useDismissPopover(anchor, Boolean(visible || popover) && !forwardOpen && !confirmDelete, close);
  return (
    <div ref={anchor} className={`message-actions ${visible || popover || forwardOpen || confirmDelete ? "is-open" : ""}`}>
      <IconButton label={t("Reply")} onClick={() => { app.setEditing(null); app.setReplyingTo(message); close(); }}><MessageCircleReply /></IconButton>
      <IconButton label={t("React")} aria-expanded={popover === "reactions"} onClick={() => togglePopover("reactions")}><SmilePlus /></IconButton>
      {message.text && <IconButton label={t("Copy")} onClick={() => {
        if (!navigator.clipboard) { app.announce("Could not copy the message."); return; }
        void navigator.clipboard.writeText(message.text).then(() => {
          app.announce("Message copied.");
          close();
        }).catch(() => app.announce("Could not copy the message."));
      }}><Copy /></IconButton>}
      {canEdit && <IconButton label={t("Edit")} onClick={() => { app.setReplyingTo(null); app.setEditing(message); close(); }}><Pencil /></IconButton>}
      <IconButton label={message.pinnedAt ? t("Unpin") : t("Pin")} active={Boolean(message.pinnedAt)} onClick={() => { void app.togglePin(message); close(); }}><Pin /></IconButton>
      <IconButton label={t("Forward")} onClick={() => { setPopover(null); setForwardOpen(true); }}><Forward /></IconButton>
      <IconButton label={t("Delete message")} aria-expanded={popover === "delete"} onClick={() => togglePopover("delete")}><Trash2 /></IconButton>
      {popover === "reactions" && <div className={`action-menu quick-reactions ${opensUp ? "opens-up" : ""}`} role="group" aria-label={t("Quick reactions")}>
        {QUICK_REACTIONS.map((emoji) => <button type="button" key={emoji} aria-pressed={message.reactions.some((reaction) => reaction.emoji === emoji && reaction.reacted)}
          onClick={() => { void app.reactToMessage(message, emoji); close(); }}>{emoji}</button>)}
      </div>}
      {popover === "delete" && <div className={`action-menu ${opensUp ? "opens-up" : ""}`}>
        <button type="button" onClick={() => { setPopover(null); setConfirmDelete("me"); }}>{t("Delete for me")}</button>
        {canDeleteForEveryone && <button type="button" className="danger-text" onClick={() => { setPopover(null); setConfirmDelete("everyone"); }}>{t("Delete for everyone")}</button>}
      </div>}
      {forwardOpen && <ForwardDialog message={message} onClose={() => { setForwardOpen(false); close(); }} />}
      {confirmDelete && <ConfirmDialog title={t("Delete message")} body={t(confirmDelete === "me" ? "Remove this message from your chat history?" : "Delete this message for everyone?")}
        confirmLabel={t("Delete")} destructive onCancel={() => setConfirmDelete(null)} onConfirm={() => {
          void app.deleteMessage(message, confirmDelete);
          setConfirmDelete(null);
          close();
        }} />}
    </div>
  );
}

function ForwardDialog({ message, onClose }: { message: Message; onClose: () => void }) {
  const t = useT();
  const app = useApp("bootstrap", "announce");
  const data = app.bootstrap!;
  const [sending, setSending] = useState(false);
  const forward = async (target: { kind: "conversation" | "channel"; id: string }) => {
    setSending(true);
    try {
      await api.forwardMessage(message.id, target.id, crypto.randomUUID());
      app.announce(t("Message forwarded."));
      onClose();
    } catch (error) { app.announce(t(errorCopy(error, "Message could not be forwarded."))); }
    finally { setSending(false); }
  };
  return <Dialog title={t("Forward message")} onClose={onClose}><div className="forward-list">{data.conversations.filter((item) => !item.archived).map((conversation) => <button key={conversation.id} disabled={sending} onClick={() => void forward({ kind: "conversation", id: conversation.id })}><ConversationAvatar saved={conversation.saved} name={conversationTitle(conversation, t)} url={conversation.avatarUrl} size={34} /><span><strong>{conversationTitle(conversation, t)}</strong><small>{t("Chat")}</small></span></button>)}{data.channels.filter((channel) => channel.kind === "text").map((channel) => <button key={channel.id} disabled={sending} onClick={() => void forward({ kind: "channel", id: channel.id })}><Hash /><span><strong>{channel.name}</strong><small>{t("Text channel")}</small></span></button>)}</div></Dialog>;
}

function Reaction({ message, reaction }: { message: Message; reaction: ReactionSummary }) {
  const app = useMessageActions();
  return <button className={`reaction ${reaction.reacted ? "is-reacted" : ""}`} aria-pressed={reaction.reacted} onClick={() => void app.reactToMessage(message, reaction.emoji)}><span>{reaction.emoji}</span>{reaction.count}</button>;
}

function ReplyReference({ preview, streamKey, onJump }: { preview: MessagePreview; streamKey: string; onJump: (id: string) => void }) {
  return <button className="reply-reference" onClick={() => onJump(preview.id)}><strong>{preview.senderName}</strong><MessagePreviewText preview={preview} streamKey={streamKey} /></button>;
}

