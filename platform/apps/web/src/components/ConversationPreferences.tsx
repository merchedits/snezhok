import { Archive, ArchiveRestore, Bell, BellOff, Pin, PinOff } from "lucide-react";
import type { ConversationSummary } from "@snezhok/contracts";
import { useT } from "../lib/i18n.js";
import { useApp } from "../state/AppContext.js";
import { useAppState } from "../state/store.js";
import { Toggle } from "./ui.js";

const PREFERENCES = [
  { key: "pinned", label: "Pin chat", undo: "Unpin chat", Icon: Pin, UndoIcon: PinOff },
  { key: "muted", label: "Mute notifications", undo: "Unmute notifications", Icon: BellOff, UndoIcon: Bell },
  { key: "archived", label: "Archive chat", undo: "Unarchive chat", Icon: Archive, UndoIcon: ArchiveRestore },
] as const;

export function ConversationPreferences({ conversation, switches = false, onChoose }: {
  conversation: ConversationSummary;
  switches?: boolean;
  onChoose?: () => void;
}) {
  const t = useT();
  const { updateConversationPreferences } = useApp("updateConversationPreferences");
  const pending = useAppState((state) => Boolean(state.pendingPreferences[conversation.id]));
  if (conversation.saved) return null;

  return PREFERENCES.map(({ key, label, undo, Icon, UndoIcon }) => {
    const active = conversation[key];
    const ActionIcon = active ? UndoIcon : Icon;
    const change = () => {
      void updateConversationPreferences(conversation.id, { [key]: !active });
      onChoose?.();
    };
    if (switches) return <div className="conversation-preference" key={key}>
      <span><Icon aria-hidden="true" />{t(label)}</span>
      <Toggle label={t(label)} checked={active} disabled={pending} onChange={change} />
    </div>;
    return <button type="button" key={key} disabled={pending} onClick={change}><ActionIcon aria-hidden="true" /><span>{t(active ? undo : label)}</span></button>;
  });
}
