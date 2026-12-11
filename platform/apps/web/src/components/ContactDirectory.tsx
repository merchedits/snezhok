import { useState } from "react";
import { Check, UserRoundPlus, X } from "lucide-react";
import type { UserSummary } from "@snezhok/contracts";
import { useT } from "../lib/i18n.js";
import { useApp } from "../state/AppContext.js";
import { Avatar, IconButton } from "./ui.js";
import { useContactActions } from "./useContactActions.js";

export function ContactDirectory({ people, addOpen = false, showRequests = false, onOpened }: {
  people: UserSummary[];
  addOpen?: boolean;
  showRequests?: boolean;
  onOpened?: () => void;
}) {
  const t = useT();
  const { bootstrap, online, verified } = useApp("bootstrap", "online", "verified");
  const actions = useContactActions(onOpened);
  const [username, setUsername] = useState("");
  const entries = bootstrap?.friends ?? [];
  const pending = showRequests ? entries.filter((entry) => entry.relationship === "incoming" || entry.relationship === "outgoing") : [];
  const available = online && verified && !actions.busy;
  const failure = (id: string) => actions.failure?.id === id && <p className="form-error" role="alert">{t(actions.failure.copy)}</p>;
  return <>
    {addOpen && <form className="sidebar-add-friend" onSubmit={async (event) => {
      event.preventDefault();
      if (await actions.addFriend(username)) setUsername("");
    }}>
      <label><span className="sr-only">{t("Username")}</span><input autoFocus value={username} onChange={(event) => setUsername(event.target.value)} placeholder={t("@username")} required /></label>
      <button className="button button-primary" disabled={!available || !username.trim().replace(/^@/, "")}>{t("Send request")}</button>
      {failure("username")}
    </form>}
    {pending.length > 0 && <details className="pending-requests" open>
      <summary>{t("Pending requests")} <span className="badge">{pending.length}</span></summary>
      {pending.map((entry) => <div key={entry.user.id}>
        <div className="directory-row">
          <Avatar user={entry.user} size={36} />
          <span className="row-copy"><strong>{entry.user.displayName}</strong><small>@{entry.user.username}</small></span>
          {entry.relationship === "incoming" ? <>
            <IconButton label={t("Accept")} disabled={!available} onClick={() => void actions.respond(entry, true)}><Check /></IconButton>
            <IconButton label={t("Decline")} disabled={!available} onClick={() => void actions.respond(entry, false)}><X /></IconButton>
          </> : <button className="text-button" disabled={!available} onClick={() => void actions.respond(entry, false)}>{t("Cancel")}</button>}
        </div>
        {failure(entry.user.id)}
      </div>)}
    </details>}
    {people.length > 0 && <h3 className="directory-heading">{t("People")}</h3>}
    {people.map((user) => {
      const relationship = entries.find((entry) => entry.user.id === user.id)?.relationship;
      const existing = bootstrap?.conversations.some((chat) => chat.kind === "direct" && !chat.saved && chat.participants.some((member) => member.id === user.id));
      const restricted = actions.failure?.id === user.id && actions.failure.restricted;
      return <div key={user.id}>
        <div className="directory-row">
          <button className="search-result" disabled={actions.busy || (!available && !existing)} onClick={() => void actions.startDirectMessage(user)}>
            <Avatar user={user} size={40} /><span><strong>{user.displayName}</strong><small>@{user.username}</small></span>
          </button>
          {!relationship && !restricted && <IconButton label={t("Add friend")} disabled={!available} onClick={() => void actions.addFriend(user.username, user.id)}><UserRoundPlus /></IconButton>}
        </div>
        {failure(user.id)}
        {restricted && !relationship && <button className="text-button directory-recovery" disabled={!available} onClick={() => void actions.addFriend(user.username, user.id)}>{t("Add friend")}</button>}
      </div>;
    })}
  </>;
}
