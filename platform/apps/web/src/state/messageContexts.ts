import { useAppActions } from "./AppContext.js";
import { useAppState } from "./store.js";

const NO_TYPING: string[] = [];

/** Subscribes only to static AppActions context — zero Zustand selector runs
 *  across mounted MessageRows on typing, presence, or unrelated store ticks. */
export function useMessageActions() {
  return useAppActions();
}

export function useTypingUserIds() {
  return useAppState(({ selection, typingByStream }) => selection ? typingByStream[selection.id] ?? NO_TYPING : NO_TYPING);
}
