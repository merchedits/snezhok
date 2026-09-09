import { useApp } from "../state/AppContext.js";
import { useTypingUserIds } from "../state/messageContexts.js";

export function TypingLine() {
  const app = useApp();
  const typingUserIds = useTypingUserIds();
  if (!typingUserIds.length) return <div className="typing-line" aria-live="polite" />;
  const known = [
    ...(app.bootstrap?.friends.map((entry) => entry.user) || []),
    ...(app.bootstrap?.conversations.flatMap((conversation) => conversation.participants) || []),
  ];
  const names = typingUserIds.map((id) => known.find((user) => user.id === id)?.displayName).filter(Boolean);
  return <div className="typing-line" aria-live="polite"><span><i /><i /><i /></span>{names.length === 1 ? `${names[0]} is typing` : names.length > 1 ? `${names.slice(0, 2).join(" and ")} are typing` : "Someone is typing"}</div>;
}

