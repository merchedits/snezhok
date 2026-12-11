import { errorCopy, useT } from "../lib/i18n.js";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Check, Hash, Server, Users, Volume2 } from "lucide-react";
import type { Id, UserSummary } from "@snezhok/contracts";
import { api, RequestError } from "../lib/api.js";
import { useApp } from "../state/AppContext.js";
import { personMatches, useDirectorySearch } from "./useDirectorySearch.js";
import { Avatar, Dialog, EmptyState, Spinner } from "./ui.js";

export function NewConversationDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const app = useApp("bootstrap", "online", "verified", "refreshBootstrap", "selectStream");
  const [selected, setSelected] = useState<Map<Id, UserSummary>>(new Map());
  const [query, setQuery] = useState("");
  const [title, setTitle] = useState("");
  const [saving, setSaving] = useState(false);
  const [createdId, setCreatedId] = useState<string | null>(null);
  const busy = useRef(false);
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const [error, setError] = useState<string | null>(null);
  const available = app.online && app.verified;
  const remote = useDirectorySearch(query, available && !createdId);
  const friends = app.bootstrap?.friends.flatMap((entry) => entry.relationship === "friend" && personMatches(entry.user, query) ? [entry.user] : []) ?? [];
  const people = new Map([...selected.values(), ...friends, ...remote.people.filter((person) => person.id !== app.bootstrap?.me.id)].map((person) => [person.id, person]));

  const create = async (event: FormEvent) => {
    event.preventDefault();
    if (!available || busy.current || (!createdId && (selected.size < 2 || !title.trim()))) return;
    busy.current = true;
    setSaving(true);
    setError(null);
    try {
      const id = createdId ?? (await api.createConversation([...selected.keys()], title.trim())).conversationId;
      if (mounted.current) setCreatedId(id);
      await app.refreshBootstrap();
      if (!mounted.current) return;
      app.selectStream({ kind: "conversation", id });
      onClose();
    } catch (cause) {
      if (cause instanceof RequestError && cause.status === 403) {
        setError("One of the selected people restricts who can add them to groups.");
      } else {
        setError(errorCopy(cause, "Group could not be created."));
      }
    } finally {
      busy.current = false;
      setSaving(false);
    }
  };
  return <Dialog title={t("New group")} onClose={onClose}>
    <form className="create-dialog-body" onSubmit={create}>
      {!createdId && <>
        <label>{t("Group name")}<input autoFocus value={title} onChange={(event) => setTitle(event.target.value)} maxLength={80} required /></label>
        <label>{t("Search people")}<input value={query} onChange={(event) => setQuery(event.target.value)} maxLength={64} /></label>
        <p className="settings-note">{t("Choose at least two people.")}</p>
        {!available && <p className="settings-note">{t("Connect to create a group.")}</p>}
        {remote.loading && <Spinner label={t("Searching…")} />}
        {remote.failed && <p className="form-error" role="alert">{t("Could not load all search results.")} <button type="button" className="text-button" onClick={remote.retry}>{t("Retry")}</button></p>}
        {people.size === 0 && !remote.loading && !remote.failed && <EmptyState icon={<Users />} text={t(query ? "No results found." : "Search by name or username to find someone.")} />}
        <div className="contact-picker">{[...people.values()].map((person) => <label key={person.id}>
          <input type="checkbox" checked={selected.has(person.id)} disabled={saving || (selected.size >= 99 && !selected.has(person.id))} onChange={(event) => {
            const checked = event.target.checked;
            setSelected((current) => {
              const next = new Map(current);
              if (checked) next.set(person.id, person);
              else next.delete(person.id);
              return next;
            });
          }} />
          <Avatar user={person} size={36} /><span><strong>{person.displayName}</strong><small>@{person.username}</small></span>
          {selected.has(person.id) && <Check />}
        </label>)}</div>
      </>}
      {error && <p className="form-error" role="alert">{t(createdId ? "Group created. Retry opening it." : error)}</p>}
      <footer><button type="button" className="button button-secondary" onClick={onClose}>{t("Cancel")}</button>
        <button className="button button-primary" disabled={!available || saving || (!createdId && (selected.size < 2 || !title.trim()))}>{t(createdId ? "Open group" : saving ? "Creating..." : "Create")}</button></footer>
    </form>
  </Dialog>;
}

export function CreateServerDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const app = useApp();
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const create = async (event: FormEvent) => {
    event.preventDefault(); setSaving(true);
    try { const result = await api.createServer(name.trim()); await app.refreshBootstrap(); app.selectStream({ kind: "channel", id: result.channelId }); onClose(); }
    catch (error) { app.announce(t(errorCopy(error, "Server could not be created."))); }
    finally { setSaving(false); }
  };
  return <Dialog title={t("Create server")} onClose={onClose}><form className="create-dialog-body" onSubmit={create}><Server className="create-dialog-icon" /><label>{t("Server name")}<input autoFocus value={name} onChange={(event) => setName(event.target.value)} maxLength={80} required /></label><footer><button type="button" className="button button-secondary" onClick={onClose}>{t("Cancel")}</button><button className="button button-primary" disabled={saving}>{saving ? t("Creating...") : t("Create server")}</button></footer></form></Dialog>;
}

export function CreateChannelDialog({ serverId, onClose }: { serverId: Id; onClose: () => void }) {
  const t = useT();
  const app = useApp();
  const [name, setName] = useState("");
  const [topic, setTopic] = useState("");
  const [kind, setKind] = useState<"text" | "voice">("text");
  const [saving, setSaving] = useState(false);
  const create = async (event: FormEvent) => {
    event.preventDefault(); setSaving(true);
    try { const result = await api.createChannel(serverId, { name: name.trim(), topic: topic.trim(), kind, categoryId: null }); await app.refreshBootstrap(); app.selectStream({ kind: "channel", id: result.channel.id }); onClose(); }
    catch (error) { app.announce(t(errorCopy(error, "Channel could not be created."))); }
    finally { setSaving(false); }
  };
  return <Dialog title={t("Create channel")} onClose={onClose}><form className="create-dialog-body" onSubmit={create}><div className="channel-type-picker"><button type="button" className={kind === "text" ? "is-selected" : ""} onClick={() => setKind("text")}><Hash />{t("Text channel")}</button><button type="button" className={kind === "voice" ? "is-selected" : ""} onClick={() => setKind("voice")}><Volume2 />{t("Voice channel")}</button></div><label>{t("Channel name")}<input value={name} onChange={(event) => setName(event.target.value)} maxLength={80} required /></label><label>{t("Topic")}<input value={topic} onChange={(event) => setTopic(event.target.value)} maxLength={1024} /></label><footer><button type="button" className="button button-secondary" onClick={onClose}>{t("Cancel")}</button><button className="button button-primary" disabled={saving}>{saving ? t("Creating...") : t("Create channel")}</button></footer></form></Dialog>;
}
