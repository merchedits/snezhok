import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, Copy, Download, Hash, Info, MessageCircleReply, MoreVertical, Phone, Pin, Search, Video, Volume2, X } from "lucide-react";
import type { Attachment, ConversationSummary, UserSummary } from "@snezhok/contracts";
import { useT } from "../lib/i18n.js";
import { useApp } from "../state/AppContext.js";
import { useCall } from "../state/CallContext.js";
import { Avatar, ConversationAvatar, conversationTitle, ConnectionNotice, EmptyState, IconButton } from "./ui.js";
import { ImageLightbox } from "./ImageLightbox.js";
import { TypingLine } from "./TypingLine.js";
import { Composer } from "./Composer.js";
import { ConversationPreferences } from "./ConversationPreferences.js";
import { useMessageLabel } from "./MessagePreviewText.js";
import { useDismissPopover } from "./useDismissPopover.js";
import { PinsDrawer, usePinnedMessages } from "./PinsDrawer.js";
import { MessageList } from "./MessageList.js";
import { SearchDialog } from "./SearchDialog.js";

export function ChatView({ searchJump = null }: { searchJump?: { id: string; streamId: string } | null } = {}) {
  const t = useT();
  const messageLabel = useMessageLabel();
  const app = useApp("bootstrap", "selection", "verified", "online", "socketConnected", "pinsOpen", "infoOpen", "setDrawerOpen", "setPinsOpen", "setInfoOpen");
  const call = useCall();
  const [jump, setJump] = useState<{ id: string; streamId: string | undefined } | null>(null);
  const [localSearchOpen, setLocalSearchOpen] = useState(false);
  useEffect(() => { setJump(searchJump); }, [searchJump]);
  const [dragging, setDragging] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const moreRef = useRef<HTMLDivElement>(null);
  const columnRef = useRef<HTMLDivElement>(null);
  const topOverlayRef = useRef<HTMLDivElement>(null);
  const bottomOverlayRef = useRef<HTMLDivElement>(null);
  const dragDepth = useRef(0);
  const [droppedFiles, setDroppedFiles] = useState<File[]>([]);
  const [image, setImage] = useState<Attachment | null>(null);
  const streamId = app.selection?.id;
  const jumpTo = useCallback((id: string) => setJump({ id, streamId }), [streamId]);
  const closeImage = useCallback(() => setImage(null), []);

  const closeMore = useCallback(() => setMoreOpen(false), []);
  useEffect(closeMore, [closeMore, streamId]);
  useDismissPopover(moreRef, moreOpen, closeMore);

  const data = app.bootstrap!;
  const selection = app.selection;
  const conversation = selection?.kind === "conversation" ? data.conversations.find((item) => item.id === selection.id) : undefined;
  const channel = selection?.kind === "channel" ? data.channels.find((item) => item.id === selection.id) : undefined;
  const pins = usePinnedMessages(channel?.kind === "voice" ? null : selection, app.verified && app.online, app.socketConnected);
  const latestPin = pins.messages[0];
  const hasLatestPin = Boolean(latestPin);

  useEffect(() => {
    const column = columnRef.current;
    const topEl = topOverlayRef.current;
    const bottomEl = bottomOverlayRef.current;
    if (!column) return;
    const sync = () => {
      if (topEl) {
        const height = Math.ceil(topEl.getBoundingClientRect().height);
        if (height > 0) column.style.setProperty("--chat-top-inset", `${height}px`);
      }
      if (bottomEl) {
        const height = Math.ceil(bottomEl.getBoundingClientRect().height);
        if (height > 0) column.style.setProperty("--chat-bottom-inset", `${height}px`);
      }
    };
    sync();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(sync);
    if (topEl) observer.observe(topEl);
    if (bottomEl) observer.observe(bottomEl);
    return () => observer.disconnect();
  }, [streamId, hasLatestPin, app.online, app.socketConnected]);

  if (!selection) return <EmptyState icon={<MessageCircleReply />} text={t("No conversation selected.")} />;
  if (channel?.kind === "voice") return <VoiceChannelView />;

  const title = conversation ? conversationTitle(conversation, t) : channel?.name || t("Conversation");
  const other = conversation?.kind === "direct" ? conversation.participants.find((member) => member.id !== data.me.id) : undefined;
  const subtitle = other ? presenceText(other, t) : channel?.topic || (conversation?.kind === "group" ? t("{count} members", { count: conversation.participants.length }) : "");
  const isOnlinePresence = Boolean(other && other.presence === "online" && !other.statusText);

  return (
    <section className="chat-view"
      onDragEnter={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        dragDepth.current += 1;
        setDragging(true);
      }}
      onDragOver={(event) => { if (event.dataTransfer.types.includes("Files")) event.preventDefault(); }}
      onDragLeave={() => { if (--dragDepth.current <= 0) { dragDepth.current = 0; setDragging(false); } }}
      onDrop={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        dragDepth.current = 0;
        setDragging(false);
        setDroppedFiles(Array.from(event.dataTransfer.files));
      }}>
      {dragging && <div className="file-drop-overlay" role="status"><Download />{t("Drop files to attach")}</div>}
      <div className="chat-content-row">
        <div className="message-column" ref={columnRef}>
          <div className="chat-top-overlay" ref={topOverlayRef}>
            <header className="content-header">
              <IconButton label={t("Back to chats")} className="mobile-only" onClick={() => app.setDrawerOpen(true)}><ArrowLeft /></IconButton>
              <button type="button" className="header-title header-identity" aria-label={t("Conversation information")} aria-expanded={app.infoOpen} onClick={() => { app.setPinsOpen(false); app.setInfoOpen(!app.infoOpen); }}>
                {channel ? <Hash /> : <ConversationAvatar saved={conversation?.saved} user={other} name={title} url={conversation?.avatarUrl} size={44} presence={other?.presence} />}
                <span>
                  <strong>{title}</strong>
                  {subtitle && <small className={isOnlinePresence ? "presence-label is-online" : undefined}>{subtitle}</small>}
                </span>
              </button>
              <div className="header-actions">
                {conversation && !conversation.saved && (
                  <>
                    <IconButton label={t("Start voice call")} disabled={!app.verified} onClick={() => void call.join(conversation.id, title)}><Phone /></IconButton>
                    <IconButton label={t("Start video call")} className="header-action-desktop" disabled={!app.verified} onClick={() => void call.join(conversation.id, title, { video: true })}><Video /></IconButton>
                  </>
                )}
                <IconButton label={t("Search in chat")} className="header-action-desktop" onClick={() => setLocalSearchOpen(true)}><Search /></IconButton>
                <div ref={moreRef} className="header-more-anchor">
                  <IconButton label={t("More actions")} aria-expanded={moreOpen} active={moreOpen} onClick={() => setMoreOpen((open) => !open)}><MoreVertical /></IconButton>
                  {moreOpen && (
                    <div className="header-more-menu" role="group" aria-label={t("More actions")}>
                      {conversation && <ConversationPreferences conversation={conversation} onChoose={closeMore} />}
                      {conversation && !conversation.saved && (
                        <button type="button" className="header-menu-mobile" disabled={!app.verified} onClick={() => { setMoreOpen(false); void call.join(conversation.id, title, { video: true }); }}>
                          <Video aria-hidden="true" /><span>{t("Start video call")}</span>
                        </button>
                      )}
                      <button type="button" className={app.pinsOpen ? "is-active" : ""} onClick={() => { setMoreOpen(false); app.setInfoOpen(false); app.setPinsOpen(!app.pinsOpen); }}>
                        <Pin aria-hidden="true" /><span>{t("Pinned messages")}</span>
                      </button>
                      <button type="button" className="header-menu-mobile" onClick={() => { setMoreOpen(false); setLocalSearchOpen(true); }}>
                        <Search aria-hidden="true" /><span>{t("Search in chat")}</span>
                      </button>
                      <button type="button" className={`header-menu-mobile ${app.infoOpen ? "is-active" : ""}`} onClick={() => { setMoreOpen(false); app.setPinsOpen(false); app.setInfoOpen(!app.infoOpen); }}>
                        <Info aria-hidden="true" /><span>{t("Conversation information")}</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </header>
            {latestPin && <div className="pinned-banner">
              <button type="button" className="pinned-banner-message" onClick={() => jumpTo(latestPin.id)}>
                <span><strong>{t("Pinned message")}</strong><small>{messageLabel(latestPin)}</small></span>
              </button>
              <IconButton label={t("Open pinned messages")} active={app.pinsOpen} onClick={() => { app.setInfoOpen(false); app.setPinsOpen(!app.pinsOpen); }}><Pin /></IconButton>
            </div>}
            <ConnectionNotice online={app.online} socketConnected={app.socketConnected} />
          </div>
          <MessageList key={selection.id} serverMode={selection.kind === "channel"} conversationKind={conversation?.kind} jump={jump?.streamId === selection.id ? jump : null} onJump={jumpTo} onImage={setImage} />
          <div className="chat-bottom-overlay" ref={bottomOverlayRef}>
            <TypingLine />
            <Composer droppedFiles={droppedFiles} />
          </div>
        </div>
        {app.infoOpen && <InfoDrawer title={title} conversation={conversation} peer={other} topic={channel?.topic || ""} />}
        {app.pinsOpen && <PinsDrawer onJump={jumpTo} pins={pins} />}
      </div>
      {localSearchOpen && <SearchDialog streamId={selection.id} onClose={() => setLocalSearchOpen(false)} onMessage={(message) => jumpTo(message.id)} />}
      {image && <ImageLightbox attachment={image} onClose={closeImage} />}
    </section>
  );
}

function InfoDrawer({ title, conversation, peer, topic }: {
  title: string;
  conversation?: ConversationSummary | undefined;
  peer?: UserSummary | undefined;
  topic: string;
}) {
  const t = useT();
  const { setInfoOpen, announce } = useApp("setInfoOpen", "announce");
  const members = conversation?.kind === "group" ? conversation.participants : [];
  return <aside className="info-drawer">
    <header><strong>{t("Details")}</strong><IconButton label={t("Close details")} onClick={() => setInfoOpen(false)}><X /></IconButton></header>
    <div className="info-identity">
      <ConversationAvatar saved={conversation?.saved} user={peer} name={title} url={conversation?.avatarUrl} presence={peer?.presence} size={72} />
      <h2>{title}</h2>
      {peer && (
        <button
          type="button"
          className="copy-username-btn"
          aria-label={t("Copy username")}
          onClick={() => {
            void navigator.clipboard?.writeText(`@${peer.username}`).then(() => announce("Username copied.")).catch(() => undefined);
          }}
        >
          @{peer.username} <Copy size={13} aria-hidden="true" />
        </button>
      )}
      {peer?.statusText && <p>{peer.statusText}</p>}
      {peer?.bio && <p>{peer.bio}</p>}
      {topic && <p>{topic}</p>}
    </div>
    {conversation && !conversation.saved && <section className="info-preferences">
      <ConversationPreferences conversation={conversation} switches />
    </section>}
    {members.length > 0 && <section>
      <h3>{t("{count} members", { count: members.length })}</h3>
      {members.map((member) => <div className="member-row" key={member.id}>
        <Avatar user={member} size={36} presence={member.presence} />
        <span><strong>{member.displayName}</strong><small>{member.statusText || `@${member.username}`}</small></span>
      </div>)}
    </section>}
  </aside>;
}

function VoiceChannelView() {
  const t = useT();
  const app = useApp();
  const call = useCall();
  const channel = app.bootstrap!.channels.find((item) => item.id === app.selection?.id);
  if (!channel) return null;
  return (
    <section className="voice-channel-view">
      <header className="content-header"><IconButton label={t("Back to chats")} className="mobile-only" onClick={() => app.setDrawerOpen(true)}><ArrowLeft /></IconButton><div className="header-title"><Volume2 /><span><strong>{channel.name}</strong><small>{channel.topic}</small></span></div><IconButton label={t("Channel information")} onClick={() => app.setInfoOpen(!app.infoOpen)}><Info /></IconButton></header>
      <ConnectionNotice online={app.online} socketConnected={app.socketConnected} />
      <div className="voice-channel-content">
        <Volume2 className="voice-channel-icon" />
        <h1>{channel.name}</h1>
        <p>{channel.connectedMembers.length ? t("{count} connected", { count: channel.connectedMembers.length }) : t("No one is connected to this voice channel.")}</p>
        <div className="voice-preview-members">{channel.connectedMembers.map((member) => <div key={member.id}><Avatar user={member} size={48} /><strong>{member.displayName}</strong></div>)}</div>
        <button className="button button-primary" onClick={() => void call.join(channel.id, channel.name)}>{call.roomId === channel.id ? t("Return to voice") : t("Join voice")}</button>
      </div>
    </section>
  );
}

function presenceText(user: UserSummary, t: ReturnType<typeof useT>) {
  if (user.statusText) return user.statusText;
  if (user.presence === "online") return t("Online");
  if (user.presence === "idle") return t("Idle");
  if (user.presence === "do-not-disturb") return t("Do not disturb");
  return t("Offline");
}
