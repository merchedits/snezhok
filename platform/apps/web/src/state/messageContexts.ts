import { createContext, useContext } from "react";
import type { AppContextValue } from "./AppContext.js";

export type MessageActionsValue = Pick<AppContextValue,
  "retryMessage" | "setReplyingTo" | "setEditing" | "reactToMessage" | "togglePin" | "deleteMessage" | "announce"
> & { meId: string | null };
export const MessageActionsContext = createContext<MessageActionsValue | null>(null);
export const TypingContext = createContext<string[]>([]);
export function useMessageActions() {
  const value = useContext(MessageActionsContext);
  if (!value) throw new Error("Message actions require AppProvider");
  return value;
}
export function useTypingUserIds() { return useContext(TypingContext); }
