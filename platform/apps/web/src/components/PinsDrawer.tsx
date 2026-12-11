import { useLanguage, useT } from "../lib/i18n.js";
import { useEffect, useState } from "react";
import { Pin, X } from "lucide-react";
import type { Message } from "@snezhok/contracts";
import { api } from "../lib/api.js";
import { useAppState } from "../state/store.js";
import type { StreamSelection } from "../state/appContextDomain.js";
import { useMessageLabel } from "./MessagePreviewText.js";
import { useApp } from "../state/AppContext.js";
import { Avatar, EmptyState, IconButton, Spinner, formatDay } from "./ui.js";

export function usePinnedMessages(selection: StreamSelection | null, enabled: boolean, socketConnected: boolean) {
  const streamId = selection?.id;
  const streamKind = selection?.kind;
  const revision = useAppState((state) => streamId ? state.pinsRevision[streamId] ?? 0 : 0);
  const [result, setResult] = useState<{ streamId: string; messages: Message[]; status: "loading" | "ready" | "failed" }>();
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!streamId || !streamKind || !enabled) return;
    let active = true;
    setResult((current) => ({ streamId, messages: current?.streamId === streamId ? current.messages : [], status: "loading" }));
    const load = async () => {
      try {
        const { messages } = await api.pinned(streamKind, streamId);
        if (active) setResult({ streamId, messages, status: "ready" });
      } catch {
        if (active) setResult((current) => ({ streamId, messages: current?.streamId === streamId ? current.messages : [], status: "failed" }));
      }
    };
    void load();
    return () => { active = false; };
  }, [attempt, enabled, revision, socketConnected, streamId, streamKind]);

  const current = result?.streamId === streamId ? result : undefined;
  return {
    messages: current?.messages ?? [],
    status: enabled ? current?.status ?? "loading" : "failed",
    retry: () => setAttempt((value) => value + 1),
  };
}

export function PinsDrawer({ onJump, pins }: { onJump: (id: string) => void; pins: ReturnType<typeof usePinnedMessages> }) {
  const t = useT();
  const language = useLanguage();
  const label = useMessageLabel();
  const app = useApp("setPinsOpen");
  const { messages, status, retry } = pins;
  return <aside className="pins-drawer"><header><strong>{t("Pinned messages")}</strong><IconButton label={t("Close pinned messages")} onClick={() => app.setPinsOpen(false)}><X /></IconButton></header><div className="pins-list">{status === "loading" ? <Spinner /> : status === "failed" ? <EmptyState icon={<Pin />} text={t("Pinned messages could not be loaded.")} action={
    <button className="button button-secondary" onClick={retry}>{t("Retry")}</button>
  } /> : messages.length === 0 ? <EmptyState icon={<Pin />} text={t("No pinned messages.")} /> : messages.map((message) => <button key={message.id} className="pin-row" onClick={() => { onJump(message.id); app.setPinsOpen(false); }}><Avatar user={message.sender} size={32} /><span><strong>{message.sender.displayName}</strong><small>{label(message)}</small></span><time>{formatDay(message.createdAt, language)}</time></button>)}</div></aside>;
}
