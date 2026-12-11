import { useT } from "../lib/i18n.js";
import { useApp } from "../state/AppContext.js";
import { useTypingUserIds } from "../state/messageContexts.js";

export function TypingLine() {
  const t = useT();
  const app = useApp("bootstrap");
  const typingUserIds = useTypingUserIds();
  if (!typingUserIds.length) return <div className="typing-line" aria-live="polite" />;
  const known = [
    ...(app.bootstrap?.friends.map((entry) => entry.user) || []),
    ...(app.bootstrap?.conversations.flatMap((conversation) => conversation.participants) || []),
  ];
  const names = typingUserIds.map((id) => known.find((user) => user.id === id)?.displayName).filter(Boolean);
  return <div className="typing-line" aria-live="polite"><span><i /><i /><i /></span>{names.length === 1 ? t("{name} is typing", { name: names[0]! }) : names.length > 1 ? t("{first} and {second} are typing", { first: names[0]!, second: names[1]! }) : t("Someone is typing")}</div>;
}

