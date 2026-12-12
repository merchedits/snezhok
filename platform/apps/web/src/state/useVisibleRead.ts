import { useEffect, useRef } from "react";
import type { Message } from "@snezhok/contracts";
import { api } from "../lib/api.js";
import { useApp } from "./AppContext.js";

// A loaded history may be behind a drawer, a call, or a search result.
export function useVisibleRead(messages: Message[], atLatest: boolean) {
  const { verified, online, selection, drawerOpen, settingsOpen, searchOpen, infoOpen, pinsOpen, socketConnected } =
    useApp("verified", "online", "selection", "drawerOpen", "settingsOpen", "searchOpen", "infoOpen", "pinsOpen", "socketConnected");
  const requested = useRef(0);
  const last = messages.findLast((row) => !row.pending && !row.failed && !row.deletedAt);
  useEffect(() => {
    if (!verified || !online || !selection || !atLatest || settingsOpen || searchOpen ||
        !last || last.streamId !== selection.id || last.streamKind !== selection.kind) return;
    const narrow = window.matchMedia?.("(max-width: 679px)");
    const read = () => {
      if (document.hidden || ((drawerOpen || infoOpen || pinsOpen) && narrow?.matches) || last.sequence <= requested.current) return;
      requested.current = last.sequence;
      void api.markRead(selection.kind, selection.id, last.sequence).catch(() => {
        if (requested.current === last.sequence) requested.current = 0;
      });
    };
    read();
    document.addEventListener("visibilitychange", read);
    narrow?.addEventListener?.("change", read);
    return () => {
      document.removeEventListener("visibilitychange", read);
      narrow?.removeEventListener?.("change", read);
    };
  }, [atLatest, last, selection, verified, online, drawerOpen, settingsOpen, searchOpen, infoOpen, pinsOpen, socketConnected]);
}
