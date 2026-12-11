import { useT } from "../lib/i18n.js";
import { useMemo, useState, type FormEvent } from "react";
import { ArrowLeft, Check, MessageCircle, Search, UserRoundPlus, Users, X } from "lucide-react";
import { useApp } from "../state/AppContext.js";
import { useContactActions } from "./useContactActions.js";
import { Avatar, ConnectionNotice, EmptyState, IconButton } from "./ui.js";

export function FriendsView() {
  const t = useT();
  const app = useApp();
  const tab = app.friendsTab;
  const [query, setQuery] = useState("");
  const [username, setUsername] = useState("");
  const actions = useContactActions();
  const available = app.online && app.verified && !actions.busy;
  const friends = app.bootstrap?.friends || [];

  const visible = useMemo(() => friends.filter((entry) => {
    if (tab === "all" && entry.relationship !== "friend") return false;
    if (tab === "online" && (entry.relationship !== "friend" || entry.user.presence === "offline")) return false;
    if (tab === "requests" && !["incoming", "outgoing"].includes(entry.relationship)) return false;
    return !query || entry.user.displayName.toLowerCase().includes(query.toLowerCase()) || entry.user.username.toLowerCase().includes(query.toLowerCase());
  }), [friends, query, tab]);

  const addFriend = async (event: FormEvent) => {
    event.preventDefault();
    if (await actions.addFriend(username)) setUsername("");
  };

  return (
    <section className="friends-view">
      <header className="content-header mobile-content-header"><IconButton label={t("Back to chats")} className="mobile-only" onClick={() => app.setDrawerOpen(true)}><ArrowLeft /></IconButton><div className="header-title"><Users /><strong>{t("Friends")}</strong></div></header>
      <ConnectionNotice online={app.online} socketConnected={app.socketConnected} />
      <div className="friends-toolbar">
        <div className="segmented-tabs" role="tablist" aria-label={t("Friend filters")}>
          <button role="tab" aria-selected={tab === "all"} onClick={() => app.showFriends("all")}>{t("All")}</button>
          <button role="tab" aria-selected={tab === "online"} onClick={() => app.showFriends("online")}>{t("Online")}</button>
          <button role="tab" aria-selected={tab === "requests"} onClick={() => app.showFriends("requests")}>{t("Requests")}</button>
        </div>
        <form className="add-friend" onSubmit={addFriend}>
          <UserRoundPlus />
          <input value={username} onChange={(event) => setUsername(event.target.value)} placeholder={t("Add by username")} aria-label={t("Username")} required />
          <button className="button button-primary" disabled={!available || !username.trim()}>{t("Send request")}</button>
        </form>
        {actions.failure && <p className="form-error" role="alert">{t(actions.failure.copy)}</p>}
        <label className="list-filter"><Search /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t("Search friends")} /></label>
      </div>
      <div className="friend-list">
        {visible.length === 0 ? <EmptyState icon={<Users />} text={tab === "requests" ? t("No pending friend requests.") : t("No friends found.")} /> : visible.map((entry) => (
          <div className="friend-row" key={entry.user.id}>
            <Avatar user={entry.user} presence={entry.user.presence} size={44} />
            <span className="row-copy"><strong>{entry.user.displayName}</strong><small>@{entry.user.username} · {t(entry.relationship === "friend" ? entry.user.presence : entry.relationship)}</small></span>
            {entry.relationship === "friend" && <IconButton label={t("Message")} disabled={!available} onClick={() => void actions.startDirectMessage(entry.user)}><MessageCircle /></IconButton>}
            {entry.relationship === "incoming" && <><IconButton label={t("Accept")} disabled={!available} onClick={() => void actions.respond(entry, true)}><Check /></IconButton><IconButton label={t("Decline")} disabled={!available} onClick={() => void actions.respond(entry, false)}><X /></IconButton></>}
            {entry.relationship === "outgoing" && <button className="button button-secondary" disabled={!available} onClick={() => void actions.respond(entry, false)}>{t("Cancel")}</button>}
          </div>
        ))}
      </div>
    </section>
  );
}
