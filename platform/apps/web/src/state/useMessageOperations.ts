import { useCallback, useEffect, useMemo, useRef, type RefObject } from "react";
import type { Attachment, Id, Message, MessageKind } from "@snezhok/contracts";
import { useStore } from "zustand";
import { useShallow } from "zustand/react/shallow";
import { desktop } from "../lib/desktopBridge.js";
import { stickerFile, type Sticker } from "../lib/stickers.js";
import { api, type DeleteScope } from "../lib/api.js";
import { cacheMessages, enqueueOutbox, loadCachedMessages, loadOutbox, removeOutbox, updateOutbox, type OutboxEntry } from "../lib/offlineStore.js";
import { applyContextJumpRanges, applyHistoryPageRanges, cacheBootstrap, contiguousMessagesForCache, isPermanentOutboxFailure, mergeMessage, mergeMessages, outboxDelay, resolveHistoryGaps, selectionKey, toPreview, userMessage, type StreamSelection } from "./appContextDomain.js";
import { mergeMessagePage } from "./realtimeProjection.js";
import { stateSetter, type AppStore } from "./store.js";
import type { AppContextValue } from "./AppContext.js";

interface Session {
  sessionGeneration: RefObject<number>;
  ownerRef: RefObject<Id | null>;
  flushingOutbox: RefObject<Set<Id>>;
  sessionIsActive(generation: number, owner: Id | null): boolean;
}

export function useMessageOperations(store: AppStore, { sessionGeneration, ownerRef, flushingOutbox, sessionIsActive }: Session, announce: AppContextValue["announce"]) {
  const { status, selection, verified, online, socketConnected } = useStore(store, useShallow((state) => ({
    status: state.status, selection: state.selection, verified: state.verified, online: state.online, socketConnected: state.socketConnected,
  })));
  const { setMessagesByStream, setReplyingTo, setEditing } = useMemo(() => ({
    setMessagesByStream: stateSetter(store, "messagesByStream"),
    setReplyingTo: stateSetter(store, "replyingTo"),
    setEditing: stateSetter(store, "editing"),
  }), [store]);
  const pageLoads = useRef(new Map<string, Promise<void>>());
  const cacheStream = useCallback((key: string, rows: Message[], ranges = store.getState().loadedRangesByStream[key]) => {
    void cacheMessages(key, contiguousMessagesForCache(rows, ranges));
  }, [store]);
  const loadMessages = useCallback(async (target: StreamSelection, cursor?: string) => {
    const generation = sessionGeneration.current;
    const ownerId = ownerRef.current;
    const key = selectionKey(target);
    if (!store.getState().verified) return;
    const requestKey = `${generation}:${key}`;
    const pending = pageLoads.current.get(requestKey);
    if (pending) return pending;
    const priorRows = store.getState().messagesByStream[key];
    const load = async () => {
      try {
        const page = await api.messages(target.kind, target.id, cursor);
        if (!sessionIsActive(generation, ownerId)) return;
        const data = store.getState().bootstrap;
        if (!(target.kind === "conversation" ? data?.conversations : data?.channels)?.some((item) => item.id === target.id)) return;
        // Commit the new page and its pagination header together so virtual
        // anchoring sees the final geometry for the new history in one render.
        store.setState((state) => {
          const existing = state.messagesByStream[key] ?? [];
          const existingById = new Map(priorRows?.map((row) => [row.id, row]));
          const newer = existing.filter((row) => row.pending || row.failed || existingById.get(row.id) !== row);
          const unique = mergeMessagePage(page.items, cursor ? mergeMessages([...existing, ...page.items, ...newer]) : newer, state);
          if (desktop.isDesktop() && ownerId) void desktop.upsertMessages(ownerId, target.id, page.items);
          const history = applyHistoryPageRanges(existing, unique, state.loadedRangesByStream[key], page.items, cursor, page.nextCursor);
          cacheStream(key, unique, history.ranges);
          return {
            messagesByStream: { ...state.messagesByStream, [key]: unique },
            cursors: { ...state.cursors, [key]: page.nextCursor },
            historyFailed: { ...state.historyFailed, [key]: false },
            loadedRangesByStream: { ...state.loadedRangesByStream, [key]: history.ranges },
            historyGapsByStream: { ...state.historyGapsByStream, [key]: history.gaps },
          };
        });
      } catch (error) {
        if (!sessionIsActive(generation, ownerId)) return;
        if (cursor) announce("Could not load older messages. Try again.");
        else store.setState(({ historyFailed }) => ({ historyFailed: { ...historyFailed, [key]: true } }));
      } finally {
        pageLoads.current.delete(requestKey);
        if (sessionIsActive(generation, ownerId)) store.setState(({ loadingByStream }) => ({ loadingByStream: { ...loadingByStream, [key]: false } }));
      }
    };
    const request = Promise.resolve().then(load);
    pageLoads.current.set(requestKey, request);
    store.setState(({ loadingByStream }) => ({ loadingByStream: { ...loadingByStream, [key]: true } }));
    return request;
  }, [announce, sessionIsActive, store]);

  useEffect(() => {
    if (!selection || status !== "ready") return;
    const key = selectionKey(selection);
    let active = true;
    void loadCachedMessages(key).then((cached) => {
      if (active && cached.length && !store.getState().messagesByStream[key]?.length) {
        setMessagesByStream((current) => ({ ...current, [key]: mergeMessagePage(cached, current[key] ?? [], store.getState()) }));
      }
    });
    return () => { active = false; };
  }, [status, selection, store]);

  useEffect(() => {
    if (selection && status === "ready" && verified) void loadMessages(selection);
  }, [loadMessages, selection, status, verified]);

  const loadOlder = useCallback(async () => {
    const { selection, cursors } = store.getState();
    if (!selection) return;
    const cursor = cursors[selectionKey(selection)];
    if (cursor) await loadMessages(selection, cursor);
  }, [loadMessages, store]);

  const findMessage = useCallback(async (id: Id, active: () => boolean) => {
    const { selection } = store.getState();
    if (!selection) return -1;
    const key = selectionKey(selection);
    await pageLoads.current.get(`${sessionGeneration.current}:${key}`);
    const already = store.getState().messagesByStream[key]?.findIndex((message) => message.id === id) ?? -1;
    if (already >= 0) return already;

    // Fast O(1) context jump directly around the target message instead of
    // walking backwards 50-message pages one-by-one across thousands of rows.
    try {
      const ctx = await api.messageContext(id, 40);
      if (!active() || store.getState().selection !== selection) return -1;
      if (ctx.items.some((item) => item.id === id)) {
        let foundIndex = -1;
        store.setState((state) => {
          const existing = state.messagesByStream[key] ?? [];
          const merged = mergeMessagePage(ctx.items, existing, state);
          foundIndex = merged.findIndex((item) => item.id === id);
          const history = applyContextJumpRanges(existing, merged, state.loadedRangesByStream[key], ctx.items);
          cacheStream(key, merged, history.ranges);
          return {
            messagesByStream: { ...state.messagesByStream, [key]: merged },
            loadedRangesByStream: { ...state.loadedRangesByStream, [key]: history.ranges },
            historyGapsByStream: { ...state.historyGapsByStream, [key]: history.gaps },
          };
        });
        if (foundIndex >= 0) return foundIndex;
      }
    } catch {
      // Fall back to bounded cursor paging if context lookup fails.
    }

    let previousCursor: string | undefined;
    let pagesWalked = 0;
    while (active() && store.getState().selection === selection && pagesWalked < 8) {
      const { messagesByStream, cursors } = store.getState();
      const index = messagesByStream[key]?.findIndex((message) => message.id === id) ?? -1;
      if (index >= 0) return index;
      const cursor = cursors[key];
      if (!cursor || cursor === previousCursor) break;
      previousCursor = cursor;
      pagesWalked += 1;
      await loadMessages(selection, cursor);
    }
    if (!active() || store.getState().selection !== selection) return -1;
    return store.getState().messagesByStream[key]?.findIndex((message) => message.id === id) ?? -1;
  }, [loadMessages, store]);

  const sendMessage = useCallback(async ({ text, kind, attachments, replyTo }: { text: string; kind: MessageKind; attachments: Attachment[]; replyTo?: Message | null }, queued?: () => void) => {
    const { selection, bootstrap, replyingTo: activeReply } = store.getState();
    const replyingTo = replyTo !== undefined ? replyTo : activeReply;
    if (!selection || !bootstrap?.me) return;
    if (navigator.onLine && !store.getState().verified) throw new Error("Session not yet verified");
    const generation = sessionGeneration.current;
    const ownerId = bootstrap.me.id;
    const clientId = crypto.randomUUID();
    const key = selectionKey(selection);
    const optimistic: Message = {
      id: clientId,
      clientId,
      streamId: selection.id,
      streamKind: selection.kind,
      sequence: Date.now(),
      sender: bootstrap.me,
      kind,
      text,
      replyTo: replyingTo ? toPreview(replyingTo) : null,
      forwardedFrom: null,
      attachments,
      reactions: [],
      createdAt: Date.now(),
      editedAt: null,
      deletedAt: null,
      pinnedAt: null,
      pending: true,
      failed: false,
    };
    const outbox: OutboxEntry = {
      clientId, streamId: selection.id, streamKind: selection.kind, text, kind,
      replyToId: replyingTo?.id || null,
      attachmentIds: attachments.map((attachment) => attachment.id),
      optimistic, createdAt: Date.now(),
    };
    try {
      await enqueueOutbox(outbox);
    } catch (error) {
      if (sessionIsActive(generation, ownerId)) announce("Message was not queued: {error}", { error: userMessage(error) });
      throw error;
    }
    if (!sessionIsActive(generation, ownerId)) {
      await removeOutbox(clientId).catch(() => undefined);
      return;
    }
    setMessagesByStream((current) => {
      const next = mergeMessage(current[key] || [], optimistic);
      cacheStream(key, next);
      return { ...current, [key]: next };
    });
    setReplyingTo((current) => current === replyingTo ? null : current);
    queued?.();
    if (!navigator.onLine) return;
    let result: { message: Message };
    try {
      result = await api.sendMessage(selection.kind, selection.id, {
        clientId,
        text,
        kind,
        replyToId: replyingTo?.id || null,
        attachmentIds: attachments.map((attachment) => attachment.id),
      });
    } catch (error) {
      if (!sessionIsActive(generation, ownerId)) {
        await removeOutbox(clientId).catch(() => undefined);
        return;
      }
      setMessagesByStream((current) => {
        const next = (current[key] || []).map((message) => message.id === clientId ? { ...message, pending: false, failed: true } : message);
        cacheStream(key, next);
        return { ...current, [key]: next };
      });
      if (navigator.onLine) announce(userMessage(error));
      return;
    }
    if (!sessionIsActive(generation, ownerId)) {
      await removeOutbox(clientId).catch(() => undefined);
      return;
    }
    setMessagesByStream((current) => {
      const next = mergeMessage(current[key] || [], result.message);
      cacheStream(key, next);
      return { ...current, [key]: next };
    });
    await removeOutbox(clientId).catch((error) => announce("Message sent, but offline queue cleanup failed: {error}", { error: userMessage(error) }));
  }, [announce, sessionIsActive, store]);

  const editMessage = useCallback(async (message: Message, text: string) => {
    const generation = sessionGeneration.current;
    const ownerId = ownerRef.current;
    try {
      const result = await api.editMessage(message.id, text);
      if (!sessionIsActive(generation, ownerId)) return;
      const key = `${message.streamKind}:${message.streamId}`;
      setMessagesByStream((current) => {
        if (store.getState().hiddenMessages[message.id]) return current;
        const next = mergeMessage(current[key] ?? [], result.message);
        cacheStream(key, next);
        return { ...current, [key]: next };
      });
      setEditing((current) => current?.id === message.id ? null : current);
    } catch (error) { if (sessionIsActive(generation, ownerId)) announce(userMessage(error)); }
  }, [announce, sessionIsActive, setEditing, setMessagesByStream, store]);

  const retryMessage = useCallback(async (message: Message) => {
    const generation = sessionGeneration.current;
    const ownerId = ownerRef.current;
    if (!ownerId) return;
    const key = `${message.streamKind}:${message.streamId}`;
    const clientId = message.clientId ?? message.id;
    if (flushingOutbox.current.has(clientId)) return;
    flushingOutbox.current.add(clientId);
    try {
      try {
        await enqueueOutbox({
          clientId, streamId: message.streamId, streamKind: message.streamKind, text: message.text, kind: message.kind,
          replyToId: message.replyTo?.id || null, attachmentIds: message.attachments.map((attachment) => attachment.id),
          optimistic: { ...message, clientId, pending: true, failed: false }, createdAt: message.createdAt,
        });
      } catch (error) {
        if (sessionIsActive(generation, ownerId)) announce("Message was not queued: {error}", { error: userMessage(error) });
        return;
      }
      if (!sessionIsActive(generation, ownerId)) {
        await removeOutbox(clientId).catch(() => undefined);
        return;
      }
      setMessagesByStream((current) => ({
        ...current,
        [key]: (current[key] || []).map((item) => item.id === message.id || item.clientId === clientId ? { ...item, failed: false, pending: true } : item),
      }));
      try {
        const result = await api.sendMessage(message.streamKind, message.streamId, {
          clientId,
          text: message.text,
          kind: message.kind,
          replyToId: message.replyTo?.id || null,
          attachmentIds: message.attachments.map((attachment) => attachment.id),
        });
        if (!sessionIsActive(generation, ownerId)) {
          await removeOutbox(clientId).catch(() => undefined);
          return;
        }
        setMessagesByStream((current) => {
          const next = mergeMessage(current[key] || [], result.message);
          cacheStream(key, next);
          return { ...current, [key]: next };
        });
        await removeOutbox(clientId).catch((error) => announce("Message sent, but offline queue cleanup failed: {error}", { error: userMessage(error) }));
      } catch (error) {
        if (!sessionIsActive(generation, ownerId)) {
          await removeOutbox(clientId).catch(() => undefined);
          return;
        }
        setMessagesByStream((current) => {
          const next = (current[key] || []).map((item) => item.id === message.id || item.clientId === clientId ? { ...item, pending: false, failed: true } : item);
          cacheStream(key, next);
          return { ...current, [key]: next };
        });
        announce(userMessage(error));
      }
    } finally {
      flushingOutbox.current.delete(clientId);
    }
  }, [announce, sessionIsActive]);

  const flushOutbox = useCallback(async () => {
    if (!navigator.onLine || !store.getState().verified) return;
    const generation = sessionGeneration.current;
    const ownerId = ownerRef.current;
    if (!ownerId) return;
    let entries: OutboxEntry[];
    try { entries = await loadOutbox(); }
    catch (error) {
      if (sessionIsActive(generation, ownerId)) announce("Offline queue unavailable: {error}", { error: userMessage(error) });
      return;
    }
    if (!sessionIsActive(generation, ownerId)) return;
    for (const entry of entries) {
      if (!sessionIsActive(generation, ownerId)) return;
      if ((entry.nextAttemptAt ?? 0) > Date.now()) continue;
      if (flushingOutbox.current.has(entry.clientId)) continue;
      flushingOutbox.current.add(entry.clientId);
      const key = `${entry.streamKind}:${entry.streamId}`;
      setMessagesByStream((current) => {
        const next = mergeMessage(current[key] || [], { ...entry.optimistic, pending: true, failed: false });
        return { ...current, [key]: next };
      });
      try {
        const result = await api.sendMessage(entry.streamKind, entry.streamId, {
          clientId: entry.clientId, text: entry.text, kind: entry.kind,
          replyToId: entry.replyToId, attachmentIds: entry.attachmentIds,
        });
        if (!sessionIsActive(generation, ownerId)) return;
        setMessagesByStream((current) => {
          const next = mergeMessage(current[key] || [], result.message);
          cacheStream(key, next);
          return { ...current, [key]: next };
        });
        await removeOutbox(entry.clientId).catch((error) => announce("Message sent, but offline queue cleanup failed: {error}", { error: userMessage(error) }));
      } catch (error) {
        if (!sessionIsActive(generation, ownerId)) return;
        setMessagesByStream((current) => ({ ...current, [key]: (current[key] || []).map((item) => item.id === entry.clientId ? { ...item, pending: false, failed: true } : item) }));
        if (isPermanentOutboxFailure(error)) {
          await removeOutbox(entry.clientId).catch((storageError) => announce("Offline queue cleanup failed: {error}", { error: userMessage(storageError) }));
        } else {
          const attempts = (entry.attempts ?? 0) + 1;
          await updateOutbox({ ...entry, attempts, nextAttemptAt: Date.now() + outboxDelay(attempts) })
            .catch((storageError) => announce("Offline queue update failed: {error}", { error: userMessage(storageError) }));
        }
      } finally {
        flushingOutbox.current.delete(entry.clientId);
      }
    }
  }, [announce, sessionIsActive, store]);

  useEffect(() => {
    if (status !== "ready") return;
    let active = true;
    const generation = sessionGeneration.current;
    const ownerId = ownerRef.current;
    void loadOutbox().then((entries) => {
      if (!active || !sessionIsActive(generation, ownerId)) return;
      setMessagesByStream((current) => {
        const next = { ...current };
        for (const entry of entries) {
          const key = `${entry.streamKind}:${entry.streamId}`;
          next[key] = mergeMessage(next[key] || [], { ...entry.optimistic, pending: true, failed: false });
        }
        return next;
      });
    }).catch((error) => { if (active && sessionIsActive(generation, ownerId)) announce("Offline queue unavailable: {error}", { error: userMessage(error) }); });
    return () => { active = false; };
  }, [announce, sessionIsActive, status]);

  const outboxRetryTimer = useRef<number | null>(null);
  useEffect(() => {
    if (status !== "ready" || !online || !verified) return;
    let cancelled = false;
    const run = async () => {
      await flushOutbox();
      if (cancelled) return;
      const remaining = await loadOutbox().catch(() => []);
      if (cancelled || !remaining.length) return;
      const earliest = Math.min(...remaining.map((entry) => entry.nextAttemptAt ?? Date.now() + 5_000));
      const delay = Math.max(1_000, Math.min(30_000, earliest - Date.now()));
      outboxRetryTimer.current = window.setTimeout(() => void run(), delay);
    };
    void run();
    return () => {
      cancelled = true;
      if (outboxRetryTimer.current !== null) {
        window.clearTimeout(outboxRetryTimer.current);
        outboxRetryTimer.current = null;
      }
    };
  }, [flushOutbox, online, socketConnected, status, verified]);

  const editLatestMessage = useCallback(() => {
    const { selection, bootstrap, messagesByStream } = store.getState();
    if (!selection) return false;
    const latest = messagesByStream[selectionKey(selection)]?.findLast((m) => m.sender.id === bootstrap?.me.id && m.kind === "text" && m.text.trim() && !m.deletedAt && !m.pending && !m.failed);
    if (!latest) return false;
    setReplyingTo(null); setEditing(latest);
    return true;
  }, [setEditing, setReplyingTo, store]);

  const sendSticker = useCallback(async (sticker: Sticker) => {
    const { selection, verified, online } = store.getState();
    const generation = sessionGeneration.current; const ownerId = ownerRef.current;
    if (!selection || !verified || !online) return;
    try {
      const file = await stickerFile(sticker);
      if (!sessionIsActive(generation, ownerId) || store.getState().selection !== selection) return;
      const attachment = await api.upload({ file, kind: "image", quality: "original", stripLocation: true });
      if (!sessionIsActive(generation, ownerId) || store.getState().selection !== selection) return;
      await sendMessage({ text: "", kind: "media", attachments: [attachment] });
    } catch { if (sessionIsActive(generation, ownerId)) announce("Sticker could not be sent. Try again."); }
  }, [announce, sendMessage, sessionIsActive, store]);

  const deleteMessage = useCallback(async (message: Message, scope: DeleteScope) => {
    const generation = sessionGeneration.current;
    const ownerId = ownerRef.current;
    const wasLatest = store.getState().bootstrap?.conversations.some((item) => item.id === message.streamId && item.lastMessage?.id === message.id);
    try {
      const result = await api.deleteMessage(message.id, scope);
      if (!sessionIsActive(generation, ownerId)) return;
      const key = `${message.streamKind}:${message.streamId}`;
      store.setState((state) => {
        const rows = state.messagesByStream[key] ?? [];
        const hidden = "hidden" in result;
        const deletedAt = "message" in result ? result.message.deletedAt : null;
        const next = "message" in result && rows.some((row) => row.id === message.id) ? mergeMessage(rows, result.message) : rows.filter((row) => row.id !== message.id);
        const ranges = state.loadedRangesByStream[key];
        cacheStream(key, next, ranges);
        let bootstrap = state.bootstrap;
        if (bootstrap && message.streamKind === "conversation") {
          const lastMessage = next.findLast((row) => !row.deletedAt && !row.failed && !row.pending);
          const conversations = bootstrap.conversations.map((item) => item.id === message.streamId && (item.lastMessage?.id === message.id || (wasLatest && !item.lastMessage)) ? { ...item, lastMessage: lastMessage ? toPreview(lastMessage) : null } : item);
          if (conversations.some((item, index) => item !== state.bootstrap?.conversations[index])) { bootstrap = { ...bootstrap, conversations }; cacheBootstrap(bootstrap); }
        }
        return {
          messagesByStream: { ...state.messagesByStream, [key]: next },
          historyGapsByStream: ranges ? { ...state.historyGapsByStream, [key]: resolveHistoryGaps(next, ranges) } : state.historyGapsByStream,
          hiddenMessages: hidden ? { ...state.hiddenMessages, [message.id]: true } : state.hiddenMessages,
          deletedByStream: deletedAt ? { ...state.deletedByStream, [key]: { ...state.deletedByStream[key], [message.id]: deletedAt } } : state.deletedByStream,
          pinsRevision: { ...state.pinsRevision, [message.streamId]: (state.pinsRevision[message.streamId] ?? 0) + 1 },
          replyingTo: state.replyingTo?.id === message.id ? null : state.replyingTo,
          editing: state.editing?.id === message.id ? null : state.editing,
          bootstrap,
        };
      });
    } catch (error) { if (sessionIsActive(generation, ownerId)) announce(userMessage(error)); }
  }, [announce, sessionIsActive, store]);

  const reactToMessage = useCallback(async (message: Message, emoji: string) => {
    const generation = sessionGeneration.current; const ownerId = ownerRef.current;
    const reacted = message.reactions.some((reaction) => reaction.emoji === emoji && reaction.reacted);
    try {
      const result = await api.react(message.id, emoji, reacted);
      if (!sessionIsActive(generation, ownerId)) return;
      const key = `${message.streamKind}:${message.streamId}`;
      setMessagesByStream((current) => store.getState().hiddenMessages[message.id] ? current : { ...current, [key]: mergeMessage(current[key] ?? [], result.message) });
    } catch (error) { if (sessionIsActive(generation, ownerId)) announce(userMessage(error)); }
  }, [announce, sessionIsActive, setMessagesByStream, store]);

  const togglePin = useCallback(async (message: Message) => {
    const generation = sessionGeneration.current; const ownerId = ownerRef.current;
    try {
      const result = await api.pin(message.id, Boolean(message.pinnedAt));
      if (!sessionIsActive(generation, ownerId) || store.getState().hiddenMessages[message.id]) return;
      const key = `${message.streamKind}:${message.streamId}`;
      setMessagesByStream((current) => ({ ...current, [key]: mergeMessage(current[key] ?? [], result.message) }));
      store.setState(({ pinsRevision }) => ({ pinsRevision: { ...pinsRevision, [message.streamId]: (pinsRevision[message.streamId] ?? 0) + 1 } }));
      announce(message.pinnedAt ? "Message unpinned." : "Message pinned.");
    } catch (error) { if (sessionIsActive(generation, ownerId)) announce(userMessage(error)); }
  }, [announce, sessionIsActive, setMessagesByStream, store]);

  return { loadMessages, loadOlder, findMessage, sendMessage, sendSticker, editLatestMessage, retryMessage, editMessage, deleteMessage, reactToMessage, togglePin };
}
