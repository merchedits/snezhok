import { useEffect, useRef, useState } from "react";
import type { FriendEntry, UserSummary } from "@snezhok/contracts";
import { api } from "../lib/api.js";
import { errorCopy, useT } from "../lib/i18n.js";
import { useApp } from "../state/AppContext.js";

export function useContactActions(onOpened?: () => void) {
  const t = useT();
  const app = useApp("bootstrap", "selectStream", "refreshBootstrap", "replaceFriend", "removeFriendEntry", "announce");
  const active = useRef(false);
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ id: string; copy: string; restricted: boolean } | null>(null);

  async function run(id: string, work: () => Promise<void>, fallback: string, direct = false) {
    if (lock.current) return false;
    lock.current = true;
    setBusy(true);
    setFailure(null);
    try {
      await work();
      return true;
    } catch (error) {
      const restricted = direct && typeof error === "object" && error !== null && "status" in error && error.status === 403;
      setFailure({ id, copy: restricted ? "You can’t start a chat with this person." : errorCopy(error, fallback), restricted });
      return false;
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  const startDirectMessage = (user: UserSummary) => run(user.id, async () => {
    const existing = app.bootstrap?.conversations.find((item) => item.kind === "direct" && !item.saved && item.participants.some((member) => member.id === user.id));
    const id = existing?.id ?? (await api.createConversation([user.id])).conversationId;
    if (!existing) await app.refreshBootstrap();
    if (!active.current) return;
    app.selectStream({ kind: "conversation", id });
    onOpened?.();
  }, "Conversation could not be created.", true);

  const addFriend = (username: string, id = "username") => run(id, async () => {
    const result = await api.sendFriendRequest(username.trim().replace(/^@/, ""));
    app.replaceFriend(result.entry);
    app.announce(t("Friend request sent."));
  }, "Request failed. Retry.");

  const respond = (entry: FriendEntry, accept: boolean) => run(entry.user.id, async () => {
    if (!entry.requestId) return;
    if (entry.relationship === "outgoing") {
      await api.cancelFriendRequest(entry.requestId);
      app.removeFriendEntry(entry.user.id);
    } else {
      const result = await api.respondFriendRequest(entry.requestId, accept);
      if (accept) app.replaceFriend(result.entry);
      else app.removeFriendEntry(entry.user.id);
    }
  }, "Request failed. Retry.");

  return { startDirectMessage, addFriend, respond, busy, failure };
}
