import { useT } from "../lib/i18n.js";
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import {
  ChevronDown,
  ChevronRight,
  Hash,
  Home,
  Mic,
  MicOff,
  PhoneOff,
  Plus,
  Settings,
  Volume2,
} from "lucide-react";
import type { ChannelSummary, Id, ServerSummary } from "@snezhok/contracts";
import { productCapabilities } from "../config/productCapabilities.js";
import { useApp } from "../state/AppContext.js";
import { useCall } from "../state/CallContext.js";
import { CallDuration } from "./CallDuration.js";
import { Avatar, IconButton } from "./ui.js";
import { CreateChannelDialog, CreateServerDialog } from "./CreateDialogs.js";

import { HomeSidebar } from "./HomeSidebar.js";
import type { Message } from "@snezhok/contracts";

const SIDEBAR_STORAGE_KEY = "snezhok.web.sidebarWidth";
const SIDEBAR_MIN = 260;
const SIDEBAR_MAX = 560;
const SIDEBAR_DEFAULT = 396;

function readStoredSidebarWidth(): number | null {
  try {
    const raw = localStorage.getItem(SIDEBAR_STORAGE_KEY);
    if (!raw) return null;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed >= SIDEBAR_MIN && parsed <= SIDEBAR_MAX ? Math.round(parsed) : null;
  } catch {
    return null;
  }
}

function clampSidebarWidth(value: number): number {
  const viewportMax = typeof window !== "undefined" && window.innerWidth > 0
    ? Math.max(SIDEBAR_MIN, Math.floor(window.innerWidth * 0.48))
    : SIDEBAR_MAX;
  return Math.round(Math.max(SIDEBAR_MIN, Math.min(Math.min(SIDEBAR_MAX, viewportMax), value)));
}

export function Navigation({ onMessage, showCallBar = true }: { onMessage?: ((message: Message) => void) | undefined; showCallBar?: boolean } = {}) {
  const t = useT();
  const app = useApp("bootstrap", "selection", "selectStream", "drawerOpen", "view");
  const data = app.bootstrap;
  const selectStream = app.selectStream;
  const selectedChannel = data?.channels.find((channel) => app.selection?.kind === "channel" && channel.id === app.selection.id);
  const [serverId, setServerId] = useState<Id | null>(selectedChannel?.serverId || null);
  const [createServerOpen, setCreateServerOpen] = useState(false);
  const shellRef = useRef<HTMLDivElement>(null);
  const handleRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ pointerId: number; startX: number; startWidth: number; width: number } | null>(null);
  const [resizing, setResizing] = useState(false);
  const [sidebarWidth, setSidebarWidth] = useState<number>(() => readStoredSidebarWidth() ?? SIDEBAR_DEFAULT);

  useEffect(() => {
    const stored = readStoredSidebarWidth();
    if (stored !== null) {
      document.documentElement.style.setProperty("--sidebar-custom-width", `${stored}px`);
    }
    return () => {
      document.documentElement.classList.remove("is-resizing-sidebar");
    };
  }, []);

  const applySidebarWidth = (next: number, persist: boolean) => {
    const clamped = clampSidebarWidth(next);
    document.documentElement.style.setProperty("--sidebar-custom-width", `${clamped}px`);
    handleRef.current?.setAttribute("aria-valuenow", String(clamped));
    if (persist) {
      setSidebarWidth(clamped);
      try { localStorage.setItem(SIDEBAR_STORAGE_KEY, String(clamped)); } catch { /* Storage unavailable. */ }
    }
    return clamped;
  };

  const resetSidebarWidth = () => {
    document.documentElement.style.removeProperty("--sidebar-custom-width");
    setSidebarWidth(SIDEBAR_DEFAULT);
    handleRef.current?.setAttribute("aria-valuenow", String(SIDEBAR_DEFAULT));
    try { localStorage.removeItem(SIDEBAR_STORAGE_KEY); } catch { /* Storage unavailable. */ }
  };

  const currentRenderedWidth = () => {
    const measured = shellRef.current?.querySelector<HTMLElement>(".context-sidebar")?.getBoundingClientRect().width;
    if (measured && measured > 0) return measured + 12;
    return readStoredSidebarWidth() ?? sidebarWidth;
  };

  const startResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const startWidth = currentRenderedWidth();
    dragRef.current = { pointerId: event.pointerId, startX: event.clientX, startWidth, width: clampSidebarWidth(startWidth) };
    document.documentElement.classList.add("is-resizing-sidebar");
    setResizing(true);
  };

  const moveResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    drag.width = applySidebarWidth(drag.startWidth + (event.clientX - drag.startX), false);
  };

  const finishResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    event.currentTarget.releasePointerCapture?.(event.pointerId);
    document.documentElement.classList.remove("is-resizing-sidebar");
    setResizing(false);
    applySidebarWidth(drag.width, true);
  };

  const onHandleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      applySidebarWidth(currentRenderedWidth() - 16, true);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      applySidebarWidth(currentRenderedWidth() + 16, true);
    } else if (event.key === "Home") {
      event.preventDefault();
      applySidebarWidth(SIDEBAR_MIN, true);
    } else if (event.key === "End") {
      event.preventDefault();
      applySidebarWidth(SIDEBAR_MAX, true);
    } else if (event.key === "Enter" || event.key === "0") {
      event.preventDefault();
      resetSidebarWidth();
    }
  };

  useEffect(() => {
    if (!productCapabilities.servers) {
      setServerId(null);
      if (app.selection?.kind === "channel") {
        const conversation = data?.conversations.find((item) => !item.archived) ?? data?.conversations[0];
        if (conversation) selectStream({ kind: "conversation", id: conversation.id });
      }
    } else if (selectedChannel) setServerId(selectedChannel.serverId);
    else if (app.selection?.kind === "conversation") setServerId(null);
  }, [app.selection?.kind, data?.conversations, selectStream, selectedChannel?.serverId]);

  if (!data) return null;

  const chooseHome = () => {
    setServerId(null);
    const currentConversation = app.selection?.kind === "conversation";
    if (!currentConversation && data.conversations[0]) app.selectStream({ kind: "conversation", id: data.conversations[0].id });
  };

  const chooseServer = (server: ServerSummary) => {
    setServerId(server.id);
    const currentBelongs = app.selection?.kind === "channel" && data.channels.some((channel) => channel.id === app.selection?.id && channel.serverId === server.id);
    if (!currentBelongs) {
      const first = data.channels.filter((channel) => channel.serverId === server.id).sort((a, b) => a.position - b.position)[0];
      if (first) app.selectStream({ kind: "channel", id: first.id });
    }
  };

  const inboxOpen = app.drawerOpen || (!app.selection && app.view === "stream");
  return (
    <div ref={shellRef} className={`navigation-shell ${productCapabilities.servers ? "has-server-rail" : ""} ${inboxOpen ? "is-open" : ""}`}>
      {productCapabilities.servers ? <nav className="server-rail" aria-label={t("Servers")}>
        <button className={`server-button home-button ${serverId === null ? "is-selected" : ""}`} onClick={chooseHome} aria-label={t("Home")} title={t("Home")}><Home /></button>
        <div className="rail-rule" />
        <div className="server-list">
          {[...data.servers].sort((a, b) => a.position - b.position).map((server) => (
            <button key={server.id} className={`server-button ${serverId === server.id ? "is-selected" : ""} ${server.unread ? "has-unread" : ""}`} onClick={() => chooseServer(server)} aria-label={server.name} title={server.name}>
              {server.iconUrl ? <img src={server.iconUrl} alt="" /> : server.name.slice(0, 2).toUpperCase()}
              {server.mentionCount > 0 && <span className="badge">{server.mentionCount > 99 ? "99+" : server.mentionCount}</span>}
            </button>
          ))}
        </div>
        <button className="server-button add-server" aria-label={t("Add server")} title={t("Add server")} onClick={() => setCreateServerOpen(true)}><Plus /></button>
      </nav> : null}

      {productCapabilities.servers && serverId ? <ServerSidebar serverId={serverId} showCallBar={showCallBar} /> : <HomeSidebar drawerOpen={inboxOpen} onMessage={onMessage}>{showCallBar ? <CompactCallBar /> : null}</HomeSidebar>}
      <div
        ref={handleRef}
        className={`sidebar-resize-handle ${resizing ? "is-dragging" : ""}`}
        role="separator"
        aria-orientation="vertical"
        aria-label={t("Resize sidebar")}
        aria-valuemin={SIDEBAR_MIN}
        aria-valuemax={SIDEBAR_MAX}
        aria-valuenow={sidebarWidth}
        tabIndex={0}
        onPointerDown={startResize}
        onPointerMove={moveResize}
        onPointerUp={finishResize}
        onPointerCancel={finishResize}
        onDoubleClick={resetSidebarWidth}
        onKeyDown={onHandleKeyDown}
      />
      {productCapabilities.servers && createServerOpen ? <CreateServerDialog onClose={() => setCreateServerOpen(false)} /> : null}
    </div>
  );
}

function ServerSidebar({ serverId, showCallBar = true }: { serverId: Id; showCallBar?: boolean }) {
  const t = useT();
  const app = useApp();
  const data = app.bootstrap!;
  const server = data.servers.find((item) => item.id === serverId);
  const categories = data.categories.filter((category) => category.serverId === serverId).sort((a, b) => a.position - b.position);
  const looseChannels = data.channels.filter((channel) => channel.serverId === serverId && !channel.categoryId).sort((a, b) => a.position - b.position);
  const [collapsed, setCollapsed] = useState<Set<Id>>(new Set(categories.filter((category) => category.collapsed).map((category) => category.id)));
  const [serverMenu, setServerMenu] = useState(false);
  const [createChannelOpen, setCreateChannelOpen] = useState(false);

  const channelRow = (channel: ChannelSummary) => {
    const selected = app.selection?.kind === "channel" && app.selection.id === channel.id;
    return (
      <button key={channel.id} className={`channel-row ${selected ? "is-selected" : ""} ${channel.unreadCount > 0 ? "has-unread" : ""}`} onClick={() => app.selectStream({ kind: "channel", id: channel.id })}>
        {channel.kind === "text" ? <Hash /> : <Volume2 />}
        <span>{channel.name}</span>
        {channel.mentionCount > 0 && <i className="badge">{channel.mentionCount}</i>}
        {channel.kind === "voice" && channel.connectedMembers.length > 0 && <small>{channel.connectedMembers.length}</small>}
      </button>
    );
  };

  return (
    <aside className="context-sidebar server-sidebar" aria-label={t("{name} channels", { name: server?.name || t("Server") })}>
      <div className="server-header-wrap"><button className="server-header" aria-expanded={serverMenu} onClick={() => setServerMenu(!serverMenu)}><strong>{server?.name || t("Server")}</strong><ChevronDown /></button>{serverMenu && <div className="server-menu"><button onClick={() => { setServerMenu(false); setCreateChannelOpen(true); }}><Plus />{t("Create channel")}</button></div>}</div>
      <div className="channel-list">
        {looseChannels.map(channelRow)}
        {categories.map((category) => {
          const isCollapsed = collapsed.has(category.id);
          const channels = data.channels.filter((channel) => channel.categoryId === category.id).sort((a, b) => a.position - b.position);
          return (
            <section key={category.id} className="channel-category">
              <button className="category-heading" aria-expanded={!isCollapsed} onClick={() => setCollapsed((current) => {
                const next = new Set(current);
                if (next.has(category.id)) next.delete(category.id); else next.add(category.id);
                return next;
              })}>{isCollapsed ? <ChevronRight /> : <ChevronDown />} {category.name}</button>
              {!isCollapsed && channels.map((channel) => (
                <div key={channel.id}>
                  {channelRow(channel)}
                  {channel.kind === "voice" && channel.connectedMembers.length > 0 && (
                    <div className="voice-members">
                      {channel.connectedMembers.map((member) => <button key={member.id} onClick={() => app.setInfoOpen(true)}><Avatar user={member} size={24} /><span>{member.displayName}</span></button>)}
                    </div>
                  )}
                </div>
              ))}
            </section>
          );
        })}
      </div>
      {showCallBar ? <CompactCallBar /> : null}
      <AccountFooter />
      {createChannelOpen && <CreateChannelDialog serverId={serverId} onClose={() => setCreateChannelOpen(false)} />}
    </aside>
  );
}

export function CompactCallBar() {
  const t = useT();
  const call = useCall();
  if (!call.roomId || call.surfaceOpen) return null;
  return (
    <div className="compact-call-bar">
      <button className="call-identity" aria-label={t("Return to call")} onClick={() => call.setSurfaceOpen(true)}><strong>{call.title}</strong><small>{call.status === "connected" && call.connectedAt !== null ? <CallDuration connectedAt={call.connectedAt} /> : t(call.status)}</small></button>
      <IconButton disabled={call.status !== "connected"} label={call.muted ? t("Unmute") : t("Mute")} active={call.muted} onClick={() => void call.toggleMute()}>{call.muted ? <MicOff /> : <Mic />}</IconButton>
      <IconButton label={t("Disconnect")} className="danger-icon" onClick={() => { void call.leave(); }}><PhoneOff /></IconButton>
    </div>
  );
}

function AccountFooter() {
  const t = useT();
  const app = useApp("me", "setSettingsOpen");
  const me = app.me!;
  return (
    <footer className="account-footer">
      <Avatar user={me} size={40} presence={me.presence} />
      <button type="button" className="account-copy" onClick={() => app.setSettingsOpen(true)}><strong>{me.displayName}</strong><small>@{me.username}</small></button>
      <IconButton label={t("Settings")} onClick={() => app.setSettingsOpen(true)}><Settings /></IconButton>
    </footer>
  );
}
