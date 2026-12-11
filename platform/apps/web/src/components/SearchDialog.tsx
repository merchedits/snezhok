import { useLanguage, useT } from "../lib/i18n.js";
import { useEffect, useState } from "react";
import { FileText, MessageCircle, Search } from "lucide-react";
import type { Message } from "@snezhok/contracts";
import { isUserVisibleStreamKind, productCapabilities } from "../config/productCapabilities.js";
import { api, type MessageSearchResult } from "../lib/api.js";
import { desktop } from "../lib/desktopBridge.js";
import { useApp } from "../state/AppContext.js";
import { ContactDirectory } from "./ContactDirectory.js";
import { Dialog, EmptyState, Spinner, formatTime } from "./ui.js";

type SearchState = { status: "loading" | "failed" } | { status: "ready"; result: MessageSearchResult; localOnly?: boolean };

export function SearchDialog({ streamId, onClose, onMessage }: {
  streamId?: string;
  onClose: () => void;
  onMessage: (message: Message) => void;
}) {
  const t = useT();
  const language = useLanguage();
  const { online, verified, me } = useApp("online", "verified", "me");
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState<"all" | "messages" | "media" | "files" | "links">("all");
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<SearchState | null>(null);
  const term = query.trim();
  const hasDesktopFts = desktop.isDesktop() && Boolean(me?.id);
  const available = (online && verified) || hasDesktopFts;

  useEffect(() => {
    if (!term || !available) { setState(null); return; }
    setState({ status: "loading" });
    const controller = new AbortController();

    // Desktop instant local FTS5 preview (even offline or before server responds)
    if (hasDesktopFts && me?.id && (scope === "all" || scope === "messages")) {
      void desktop.searchMessagesFts(me.id, term, streamId, 40).then((hits) => {
        if (controller.signal.aborted || !hits) return;
        const localMessages = hits.map((h) => h.payload).filter((m) => isUserVisibleStreamKind(m.streamKind));
        if (!online || !verified || localMessages.length > 0) {
          setState((prev) => (prev?.status === "ready" && !prev.localOnly ? prev : {
            status: "ready",
            localOnly: true,
            result: { people: [], messages: localMessages, files: [] },
          }));
        }
      }).catch(() => undefined);
    }

    if (!online || !verified) return () => { controller.abort(); };

    const timer = window.setTimeout(async () => {
      try {
        const result = await api.search(term, { ...(streamId ? { streamId } : {}), scope, signal: controller.signal });
        if (!controller.signal.aborted) setState({ status: "ready", result: {
          people: streamId ? [] : result.people.filter((person) => person.id !== me?.id),
          messages: result.messages.filter((message) => isUserVisibleStreamKind(message.streamKind)),
          files: streamId || !productCapabilities.servers ? [] : result.files,
        } });
      } catch {
        if (!controller.signal.aborted) {
          setState((prev) => (prev?.status === "ready" ? prev : { status: "failed" }));
        }
      }
    }, 250);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [attempt, available, hasDesktopFts, me?.id, online, scope, streamId, term, verified]);

  const results = state?.status === "ready" ? state.result : null;
  const empty = results && !results.messages.length && !results.people.length && !results.files.length;

  return (
    <Dialog title={t(streamId ? "Search in chat" : "Search")} onClose={onClose} className="search-dialog">
      <form className="search-form" onSubmit={(event) => { event.preventDefault(); setAttempt((value) => value + 1); }}>
        <label><Search /><input autoFocus value={query} maxLength={128} onChange={(event) => setQuery(event.target.value)} placeholder={t(streamId ? "Search messages" : "Search messages, people, and files")} aria-label={t("Search query")} /></label>
        <select value={scope} onChange={(event) => setScope(event.target.value as typeof scope)} aria-label={t("Search scope")}><option value="all">{t("All")}</option><option value="messages">{t("Messages")}</option><option value="media">{t("Media")}</option><option value="files">{t("Files")}</option><option value="links">{t("Links")}</option></select>
      </form>
      <div className="search-results">
        {state?.status === "loading" && <div className="search-loading"><Spinner label={t("Searching…")} /></div>}
        {state?.status === "failed" && <p className="form-error" role="alert">{t("Search failed. Retry.")} <button className="text-button" onClick={() => setAttempt((value) => value + 1)}>{t("Retry")}</button></p>}
        {!available && <EmptyState icon={<Search />} text={t("Connect to search for people and messages.")} />}
        {available && !term && <EmptyState icon={<Search />} text={t(streamId ? "Search messages" : "Search messages, people, and files.")} />}
        {empty && <EmptyState icon={<Search />} text={t("No results found.")} />}
        {results?.people.length ? <section><h3>{t("People")}</h3><ContactDirectory people={results.people} onOpened={onClose} /></section> : null}
        {results?.messages.length ? <section><h3>{t("Messages")}</h3>{results.messages.map((message) => <button className="search-result" key={message.id} onClick={() => { onMessage(message); onClose(); }}><MessageCircle /><span><strong>{message.sender.displayName}</strong><small>{message.text || t(message.kind)}</small></span><time>{formatTime(message.createdAt, language)}</time></button>)}</section> : null}
        {results?.files.length ? <section><h3>{t("Files")}</h3>{results.files.map((file) => <a className="search-result" key={file.id} href={file.url} target="_blank" rel="noreferrer"><FileText /><span><strong>{file.filename}</strong><small>{file.mimeType || t(file.kind)}</small></span></a>)}</section> : null}
      </div>
    </Dialog>
  );
}
