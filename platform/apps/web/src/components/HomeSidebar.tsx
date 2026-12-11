import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Archive, ArrowLeft, Bookmark, Globe2, Menu, Moon, Pencil, Search, Settings, UserRound, UserRoundPlus, Users, X } from "lucide-react";
import type { ConversationSummary, Message } from "@snezhok/contracts";
import { useT } from "../lib/i18n.js";
import { useApp } from "../state/AppContext.js";
import { ContactDirectory } from "./ContactDirectory.js";
import { ConversationRow } from "./ConversationRow.js";
import { NewConversationDialog } from "./CreateDialogs.js";
import { Avatar, conversationTitle, IconButton, Spinner, Toggle } from "./ui.js";
import { personMatches, useDirectorySearch } from "./useDirectorySearch.js";
import { useDismissPopover } from "./useDismissPopover.js";

const filters = ["All", "Unread", "Groups"] as const;

export function HomeSidebar({ drawerOpen, onMessage, children }: {
  drawerOpen: boolean;
  onMessage?: ((message: Message) => void) | undefined;
  children: ReactNode;
}) {
  const t = useT();
  const app = useApp("bootstrap", "selection", "view", "selectStream", "setSettingsOpen", "updateSettings", "online", "verified");
  const data = app.bootstrap!;
  const [query, setQuery] = useState("");
  const [panel, setPanel] = useState<"inbox" | "archive" | "contacts" | "new-message">("inbox");
  const [panelDirection, setPanelDirection] = useState<"none" | "forward" | "back">("none");
  const [filter, setFilter] = useState<typeof filters[number]>("All");
  const [popover, setPopover] = useState<"menu" | "compose" | null>(null);
  const [groupOpen, setGroupOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [isMobile, setIsMobile] = useState(() => Boolean(window.matchMedia?.("(max-width: 679px)").matches));
  const sidebarRef = useRef<HTMLElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const subheaderBack = useRef<HTMLButtonElement>(null);
  const pendingPanelFocus = useRef(false);
  const menuAnchor = useRef<HTMLDivElement>(null);
  const composeAnchor = useRef<HTMLDivElement>(null);
  const wasDrawerOpen = useRef(drawerOpen);
  const closePopover = useCallback(() => setPopover(null), []);
  useDismissPopover(menuAnchor, popover === "menu", closePopover);
  useDismissPopover(composeAnchor, popover === "compose", closePopover);

  useEffect(() => {
    const media = window.matchMedia?.("(max-width: 679px)");
    if (!media) return;
    const sync = (event: MediaQueryListEvent) => setIsMobile(event.matches);
    setIsMobile(media.matches);
    media.addEventListener?.("change", sync);
    return () => media.removeEventListener?.("change", sync);
  }, []);

  useEffect(() => {
    const opened = drawerOpen && !wasDrawerOpen.current;
    wasDrawerOpen.current = drawerOpen;
    if (!opened || !window.matchMedia?.("(max-width: 679px)").matches) return;
    sidebarRef.current?.focus({ preventScroll: true });
  }, [drawerOpen]);

  useEffect(() => {
    if (!pendingPanelFocus.current) return;
    pendingPanelFocus.current = false;
    if (panel === "inbox") menuAnchor.current?.querySelector("button")?.focus();
    else subheaderBack.current?.focus();
  }, [panel]);

  const changePanel = (next: typeof panel) => {
    setPopover(null);
    setQuery("");
    setAddOpen(false);
    setPanelDirection(next === panel ? "none" : next === "inbox" ? "back" : "forward");
    pendingPanelFocus.current = next !== panel;
    setPanel(next);
  };
  const term = query.trim().toLowerCase();
  const contactsOpen = panel === "contacts" || panel === "new-message";
  const searchEnabled = app.online && app.verified && panel !== "archive";
  const remote = useDirectorySearch(query, searchEnabled, panel === "inbox");
  const conversations = [...data.conversations].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt);
  const archived = conversations.filter((chat) => chat.archived);
  const inbox = conversations.filter((chat) => !chat.archived);
  const unread = inbox.filter((chat) => chat.unreadCount > 0).length;
  const saved = conversations.find((chat) => chat.saved);
  const requests = data.friends.filter((entry) => entry.relationship === "incoming").length;
  const selectStream = app.selectStream;
  const openChat = useCallback((target: { kind: "conversation"; id: string }) => {
    selectStream(target);
    setQuery("");
    setPopover(null);
  }, [selectStream]);
  const showSelectedRow = !isMobile;
  const drawRow = (conversation: ConversationSummary) => <ConversationRow key={conversation.id} conversation={conversation}
    meId={data.me.id} selectStream={openChat}
    selected={showSelectedRow && app.selection?.kind === "conversation" && app.selection.id === conversation.id && app.view === "stream"} />;

  const visibleChats = (term && panel === "inbox" ? conversations : panel === "archive" ? archived : inbox).filter((chat) => {
    if (term) return conversationTitle(chat, t).toLowerCase().includes(term)
      || (chat.kind === "direct" && chat.participants.some((user) => user.id !== data.me.id && personMatches(user, term)));
    return panel === "archive" || filter === "All" || (filter === "Unread" ? chat.unreadCount > 0 : chat.kind === "group");
  });
  const localPeople = contactsOpen ? data.friends.flatMap((entry) => entry.relationship === "friend" && personMatches(entry.user, term) ? [entry.user] : []) : [];
  const people = [...new Map([...localPeople, ...remote.people.filter((person) => person.id !== data.me.id)].map((person) => [person.id, person])).values()];
  const [systemDark, setSystemDark] = useState(() => Boolean(window.matchMedia?.("(prefers-color-scheme: dark)").matches));
  useEffect(() => {
    const media = window.matchMedia?.("(prefers-color-scheme: dark)");
    const change = (event: MediaQueryListEvent) => setSystemDark(event.matches);
    media?.addEventListener?.("change", change);
    return () => media?.removeEventListener?.("change", change);
  }, []);
  const dark = data.settings.theme === "dark" || (data.settings.theme === "system" && systemDark);
  const settingsAvailable = app.online && app.verified;

  const search = <div className="sidebar-search">
    <Search aria-hidden="true" />
    <input ref={searchInputRef} type="search" value={query} maxLength={128} onChange={(event) => setQuery(event.target.value)}
      placeholder={t("Search")} aria-label={t(contactsOpen ? "Search people" : "Search chats")} />
    {query && <IconButton label={t("Clear search")} className="search-clear" onClick={() => { setQuery(""); searchInputRef.current?.focus(); }}><X /></IconButton>}
  </div>;

  return <aside ref={sidebarRef} tabIndex={-1} className={`context-sidebar home-sidebar ${panel === "inbox" ? "is-chat-inbox" : ""}`} aria-label={t("Chats navigation")}>
    <div key={panel} className={`sidebar-panel-stage ${panelDirection !== "none" ? `sidebar-panel-${panelDirection}` : ""}`}>
      {panel === "inbox" ? <div className="sidebar-top">
        <div ref={menuAnchor} className="sidebar-menu-anchor">
          <IconButton label={t("Menu")} className={requests ? "has-requests" : ""} aria-expanded={popover === "menu"}
            onClick={() => setPopover(popover === "menu" ? null : "menu")}><Menu /></IconButton>
          {popover === "menu" && <div className="sidebar-popover header-more-menu" role="group" aria-label={t("Menu")}>
            <button type="button" className="menu-account" onClick={() => { closePopover(); app.setSettingsOpen(true, "profile"); }}>
              <Avatar user={data.me} size={40} /><span className="row-copy"><strong>{data.me.displayName}</strong><small>@{data.me.username}</small></span>
            </button>
            {saved && <button type="button" onClick={() => openChat({ kind: "conversation", id: saved.id })}><Bookmark />{t("Saved Messages")}</button>}
            <button type="button" onClick={() => changePanel("contacts")}><Users />{t("Friends")}{requests > 0 && <span className="badge">{requests}</span>}</button>
            {archived.length > 0 && <button type="button" onClick={() => changePanel("archive")}><Archive />{t("Archived chats")} <span className="badge">{archived.length}</span></button>}
            <button type="button" onClick={() => { closePopover(); app.setSettingsOpen(true); }}><Settings />{t("Settings")}</button>
            <div className="sidebar-menu-preferences">
              <div><Moon /><span>{t("Dark mode")}</span><Toggle label={t("Dark mode")} checked={dark} disabled={!settingsAvailable} onChange={(enabled) => void app.updateSettings({ theme: enabled ? "dark" : "light" })} /></div>
              <div><Globe2 /><span>{t("Language")}</span><button type="button" aria-label={t("Toggle language")} disabled={!settingsAvailable}
                onClick={() => void app.updateSettings({ language: data.settings.language === "en" ? "ru" : "en" })}>{data.settings.language === "en" ? "EN" : "RU"}</button></div>
            </div>
          </div>}
        </div>
        {search}
      </div> : <>
        <div className="sidebar-subheader">
          <IconButton ref={subheaderBack} label={t("Back to chats")} onClick={() => changePanel("inbox")}><ArrowLeft /></IconButton>
          <h2>{t(panel === "archive" ? "Archived chats" : panel === "contacts" ? "Friends" : "New message")}</h2>
          {contactsOpen && <IconButton label={t("Add friend")} aria-expanded={addOpen} onClick={() => setAddOpen(!addOpen)}><UserRoundPlus /></IconButton>}
        </div>
        {contactsOpen && <div className="sidebar-contacts-search">{search}</div>}
      </>}
      {panel === "inbox" && !term && <nav className="sidebar-tabs" aria-label={t("Chat filters")}>
        {filters.map((item) => <button type="button" aria-pressed={filter === item} key={item} onClick={() => setFilter(item)}>
          {t(item)}{item === "Unread" && unread > 0 && <span className="badge">{unread > 99 ? "99+" : unread}</span>}
        </button>)}
      </nav>}
      <div className="chat-list">
        {panel === "inbox" && !term && filter === "All" && archived.length > 0 && <button type="button" className="chat-row archive-row" onClick={() => changePanel("archive")}>
          <span className="avatar archive-avatar"><Archive /></span>
          <span className="row-copy"><strong>{t("Archived chats")}</strong><small>{archived.slice(0, 3).map((item) => conversationTitle(item, t)).join(", ")}</small></span>
          <span className="badge">{archived.length}</span>
        </button>}
        {!contactsOpen && <>
          {term && visibleChats.length > 0 && <h3 className="directory-heading">{t("Chats")}</h3>}
          {visibleChats.map(drawRow)}
          {!term && !visibleChats.length && <p className="no-results">{t(panel === "archive" ? "No archived chats." : filter === "Unread" ? "No unread chats." : filter === "Groups" ? "No group chats." : "No chats found")}</p>}
        </>}
        {(contactsOpen || people.length > 0) && <div aria-label={contactsOpen ? undefined : t("Global search")}>
          <ContactDirectory people={people} addOpen={addOpen} showRequests={contactsOpen} onOpened={() => changePanel("inbox")} />
        </div>}
        {remote.messages.length > 0 && <section className="sidebar-results">
          <h3 className="directory-heading">{t("Messages")}</h3>
          {remote.messages.map((message) => <button className="search-result" key={message.id} onClick={() => {
            if (onMessage) onMessage(message);
            else app.selectStream({ kind: message.streamKind, id: message.streamId });
            setQuery("");
          }}><Avatar user={message.sender} size={36} /><span><strong>{message.sender.displayName}</strong><small>{message.text || t(message.kind)}</small></span></button>)}
        </section>}
        {remote.loading && <div className="search-loading"><Spinner label={t("Searching…")} /></div>}
        {remote.failed && <p className="no-results" role="alert">{t("Could not load all search results.")} <button className="text-button" onClick={remote.retry}>{t("Retry")}</button></p>}
        {term.length >= 2 && !searchEnabled && panel !== "archive" && <p className="no-results">{t("Connect to search for people and messages.")}</p>}
        {term && !remote.loading && !remote.failed && !people.length && !remote.messages.length && (contactsOpen || !visibleChats.length) && <p className="no-results">{t("No results found.")}</p>}
        {contactsOpen && !term && !people.length && <p className="no-results">{t("Search by name or username to find someone.")}</p>}
      </div>
    </div>
    {children}
    {panel === "inbox" && !term && <div ref={composeAnchor} className="sidebar-compose-anchor">
      {popover === "compose" && <div className="sidebar-compose-menu header-more-menu" role="group" aria-label={t("New chat")}>
        <button type="button" onClick={() => { closePopover(); setGroupOpen(true); }}><Users />{t("New group")}</button>
        <button type="button" onClick={() => changePanel("new-message")}><UserRound />{t("New message")}</button>
      </div>}
      <IconButton label={t("New chat")} className="sidebar-compose" aria-expanded={popover === "compose"} onClick={() => setPopover(popover === "compose" ? null : "compose")}>
        {popover === "compose" ? <X /> : <Pencil />}
      </IconButton>
    </div>}
    {groupOpen && <NewConversationDialog onClose={() => setGroupOpen(false)} />}
  </aside>;
}
