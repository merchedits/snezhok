import type { AttachmentLifecycleUpdate, BootstrapPayload, DurableEventEnvelope, Id, Message, ServerToClientEvents, UserSummary } from "@snezhok/contracts";
import { cacheMessages, loadCachedMessages, removeOutbox } from "../lib/offlineStore.js";
import type { AppSocket } from "../lib/realtime.js";
import { cacheBootstrap, contiguousMessagesForCache, initialSelection, mergeMessage, mergeMessages, toPreview } from "./appContextDomain.js";
import { updateRead, type AppState, type AppStore } from "./store.js";

type Typing = Parameters<ServerToClientEvents["typing:updated"]>[0];
type ProjectedEvent = DurableEventEnvelope | { name: "typing:updated"; payload: Typing };
type Hooks = {
  onMessage(message: Message, state: AppState): void;
  onCall(payload: Parameters<ServerToClientEvents["call:updated"]>[0]): void;
  active(): boolean;
};

function mapChanged<T>(items: T[], change: (item: T) => T): T[] {
  const next = items.map(change);
  return next.some((item, index) => item !== items[index]) ? next : items;
}

export function applyAttachment(message: Message, update: AttachmentLifecycleUpdate): Message {
  const attachments = mapChanged(message.attachments, (item) => (
    item.id === update.id && (item.updatedAt ?? -1) < update.updatedAt
      ? { ...item, ...update.attachment, status: update.status, updatedAt: update.updatedAt }
      : item
  ));
  return attachments === message.attachments ? message : { ...message, attachments };
}

function replace<T>(items: T[], entry: T, matches: (item: T) => boolean) {
  const index = items.findIndex(matches);
  if (index === -1) return [...items, entry];
  const next = items.slice();
  next[index] = entry;
  return next;
}

export function applyEnvelope(event: DurableEventEnvelope, cursor: number, reduce: (event: DurableEventEnvelope) => void) {
  if (!Number.isSafeInteger(event.cursor) || event.cursor <= cursor) return cursor;
  reduce(event);
  return event.cursor;
}

function decode(name: unknown, data: unknown): ProjectedEvent | null {
  if (!data || typeof data !== "object") return null;
  const p = data as Record<string, unknown>;
  const hasId = typeof p.id === "string";
  const hasStream = typeof p.streamId === "string";
  const hasUser = typeof p.userId === "string";
  let valid = false;
  switch (name) {
    case "message:created": case "message:updated":
      valid = hasId && hasStream && (p.streamKind === "conversation" || p.streamKind === "channel") &&
        Number.isSafeInteger(p.sequence) && typeof p.text === "string" && typeof p.createdAt === "number" &&
        typeof (p.sender as UserSummary | undefined)?.id === "string" && Array.isArray(p.attachments) && Array.isArray(p.reactions);
      break;
    case "message:deleted": valid = hasId && hasStream && typeof p.deletedAt === "number"; break;
    case "attachment:updated": valid = hasId && typeof p.updatedAt === "number" && ["processing", "ready", "failed"].includes(String(p.status)) &&
      (p.attachment === null || (typeof p.attachment === "object" && p.attachment !== null && (p.attachment as { id?: string }).id === p.id)); break;
    case "conversation:updated": valid = hasId && Array.isArray(p.participants) && typeof p.title === "string"; break;
    case "channel:updated": valid = hasId && Array.isArray(p.connectedMembers) && typeof p.name === "string"; break;
    case "friend:updated": valid = typeof (p.user as UserSummary | undefined)?.id === "string"; break;
    case "friend:removed": valid = hasUser; break;
    case "conversation:removed": case "channel:removed": valid = hasId; break;
    case "presence:updated": valid = hasUser && typeof p.lastSeenAt === "number" && ["online", "offline", "idle", "do-not-disturb"].includes(String(p.presence)); break;
    case "read:updated": valid = hasUser && hasStream && Number.isSafeInteger(p.sequence) && Number(p.sequence) >= 0; break;
    case "call:updated": valid = typeof p.roomId === "string" && (p.state === "started" || p.state === "ended"); break;
    case "typing:updated": valid = hasUser && hasStream && typeof p.typing === "boolean"; break;
  }
  return valid ? { name, payload: data } as ProjectedEvent : null;
}

export function connectProjection(socket: AppSocket, store: AppStore, cursor: { current: number }, hooks: Hooks) {
  let buffering: DurableEventEnvelope[] | null = null;
  let receivedEnvelope = false;
  let live = true;
  const usable = () => live && hooks.active();
  const updateBootstrap = (update: (current: BootstrapPayload) => Partial<BootstrapPayload>, persist = true) => {
    const { bootstrap } = store.getState();
    if (!bootstrap) return;
    const patch = update(bootstrap);
    if (Object.entries(patch).every(([key, value]) => bootstrap[key as keyof BootstrapPayload] === value)) return;
    const next = { ...bootstrap, ...patch };
    store.setState({ bootstrap: next });
    if (persist) cacheBootstrap(next);
  };
  const updateRows = (key: string, update: (rows: Message[]) => Message[]) => {
    const loaded = store.getState().messagesByStream[key];
    if (loaded) {
      const next = update(loaded);
      if (next === loaded) return;
      store.setState(({ messagesByStream }) => ({ messagesByStream: { ...messagesByStream, [key]: next } }));
      void cacheMessages(key, contiguousMessagesForCache(next, store.getState().loadedRangesByStream[key]));
    } else {
      void loadCachedMessages(key).then((cached) => {
        if (!usable()) return;
        const next = update(store.getState().messagesByStream[key] ?? cached);
        if (next === cached) return;
        store.setState(({ messagesByStream }) => ({ messagesByStream: { ...messagesByStream, [key]: next } }));
        void cacheMessages(key, contiguousMessagesForCache(next, store.getState().loadedRangesByStream[key]));
      });
    }
  };

  const reduce = (event: ProjectedEvent) => {
    const { name, payload } = event;
    const state = store.getState();
    const bootstrap = state.bootstrap;
    if (!bootstrap) return;
    if ("cursor" in event && event.cursor <= bootstrap.eventCursor &&
      (name.startsWith("conversation:") || name.startsWith("channel:") || name.startsWith("friend:") || name === "presence:updated")) return;
    switch (name) {
      case "message:created":
      case "message:updated": {
        const key = `${payload.streamKind}:${payload.streamId}`;
        if (state.hiddenMessages[payload.id]) break;
        const message = applyKnownChanges(payload, state);
        const existing = state.messagesByStream[key]?.find((row) => row.id === message.id);
        if (existing && ((existing.revision ?? 0) > (message.revision ?? 0) || (existing.deletedAt && !message.deletedAt))) break;
        const conversation = bootstrap.conversations.find((item) => item.id === message.streamId);
        const seen = state.messagesByStream[key]?.some((row) => row.id === message.id) || conversation?.lastMessage?.id === message.id;
        if (name === "message:created" && !seen && !message.deletedAt) {
          const coveredByBootstrap = "cursor" in event && event.cursor <= bootstrap.eventCursor;
          if (!coveredByBootstrap && (conversation?.lastMessage?.createdAt ?? 0) <= message.createdAt) hooks.onMessage(message, state);
          const readSequence = state.readByStream[message.streamId]?.[bootstrap.me.id] ?? 0;
          if (conversation && !coveredByBootstrap) updateBootstrap((current) => ({
            conversations: mapChanged(current.conversations, (item) => item.id === message.streamId ? {
              ...item,
              ...(message.createdAt >= (item.lastMessage?.createdAt ?? 0) ? { lastMessage: toPreview(message) } : {}),
              updatedAt: Math.max(item.updatedAt || 0, message.createdAt),
              unreadCount: (item.unreadCount ?? 0) + Number(message.sender.id !== bootstrap.me.id && message.sequence > readSequence),
            } : item),
          }));
        } else if (name === "message:updated" && conversation?.lastMessage?.id === message.id && !message.deletedAt) {
          updateBootstrap((current) => ({ conversations: mapChanged(current.conversations, (item) =>
            item.id === message.streamId ? { ...item, lastMessage: toPreview(message) } : item) }));
        }
        // Reduce immediately so every subsequent event sees the same projection.
        store.setState(({ messagesByStream }) => ({ messagesByStream: { ...messagesByStream, [key]: mergeMessage(messagesByStream[key] ?? [], message) } }));
        if ((name === "message:updated" && (!existing || existing.pinnedAt !== message.pinnedAt)) || message.pinnedAt && name === "message:created") {
          store.setState(({ pinsRevision }) => ({ pinsRevision: { ...pinsRevision, [message.streamId]: (pinsRevision[message.streamId] ?? 0) + 1 } }));
        }
        const rows = store.getState().messagesByStream[key]!;
        if (state.messagesByStream[key]) void cacheMessages(key, contiguousMessagesForCache(rows, store.getState().loadedRangesByStream[key]));
        else void loadCachedMessages(key).then((cached) => {
          if (!usable()) return;
          const current = store.getState();
          const loaded = current.messagesByStream[key] ?? [];
          const merged = mergeMessagePage(cached, loaded, current);
          store.setState(({ messagesByStream }) => ({ messagesByStream: { ...messagesByStream, [key]: merged } }));
          void cacheMessages(key, contiguousMessagesForCache(merged, current.loadedRangesByStream[key]));
        });
        if (message.clientId) void removeOutbox(message.clientId).catch(() => undefined);
        break;
      }
      case "message:deleted": {
        const channel = bootstrap.channels.some((item) => item.id === payload.streamId);
        const key = `${channel ? "channel" : "conversation"}:${payload.streamId}`;
        store.setState({
          deletedByStream: { ...state.deletedByStream, [key]: { ...state.deletedByStream[key], [payload.id]: payload.deletedAt } },
          pinsRevision: { ...state.pinsRevision, [payload.streamId]: (state.pinsRevision[payload.streamId] ?? 0) + 1 },
        });
        updateRows(key, (rows) => mapChanged(rows, (item) => applyKnownChanges(item, store.getState())));
        updateBootstrap((current) => ({
          conversations: mapChanged(current.conversations, (item) => item.id === payload.streamId && item.lastMessage?.id === payload.id
            ? { ...item, lastMessage: null } : item),
        }));
        break;
      }
      case "attachment:updated": {
        if ((state.attachmentUpdates[payload.id]?.updatedAt ?? -1) >= payload.updatedAt) break;
        store.setState({ attachmentUpdates: { ...state.attachmentUpdates, [payload.id]: payload } });
        for (const key of Object.keys(state.messagesByStream)) updateRows(key, (rows) => mapChanged(rows, (row) => applyAttachment(row, payload)));
        break;
      }
      case "conversation:updated": updateBootstrap((current) => {
        const existing = current.conversations.find((item) => item.id === payload.id);
        const byId = new Map<Id, UserSummary>([
          ...current.friends.map((entry) => [entry.user.id, entry.user] as const),
          ...(existing?.participants.map((member) => [member.id, member] as const) ?? []),
        ]);
        const merged = {
          ...payload,
          participants: payload.participants.map((member) => {
            if (member.presence !== "offline") return member;
            const prev = byId.get(member.id);
            return prev && prev.presence !== "offline" ? { ...member, presence: prev.presence, lastSeenAt: Math.max(member.lastSeenAt, prev.lastSeenAt) } : member;
          }),
        };
        return { conversations: replace(current.conversations, merged, (item) => item.id === payload.id) };
      }); break;
      case "channel:updated": updateBootstrap((current) => ({ channels: replace(current.channels, payload, (item) => item.id === payload.id) })); break;
      case "conversation:removed":
      case "channel:removed": {
        const kind = name === "conversation:removed" ? "conversation" : "channel";
        updateBootstrap((current) => kind === "conversation"
          ? { conversations: current.conversations.filter((item) => item.id !== payload.id) }
          : { channels: current.channels.filter((item) => item.id !== payload.id) });
        if (state.selection?.id === payload.id) {
          socket.emit("stream:leave", { streamId: payload.id });
          const selection = initialSelection(store.getState().bootstrap!);
          store.setState({ selection, replyingTo: null, editing: null, infoOpen: false, pinsOpen: false });
          if (selection) socket.emit("stream:join", { streamId: selection.id }, () => undefined);
        }
        store.setState(({ messagesByStream, cursors, readByStream }) => {
          const key = `${kind}:${payload.id}`;
          const { [key]: rows, ...messages } = messagesByStream;
          const { [key]: page, ...pages } = cursors;
          const { [payload.id]: read, ...receipts } = readByStream;
          void cacheMessages(key, []);
          return { messagesByStream: messages, cursors: pages, readByStream: receipts };
        });
        break;
      }
      case "friend:updated": updateBootstrap((current) => ({ friends: replace(current.friends, payload, (item) => item.user.id === payload.user.id) })); break;
      case "friend:removed": updateBootstrap((current) => ({ friends: current.friends.filter((item) => item.user.id !== payload.userId) })); break;
      case "presence:updated": {
        const updateUser = (user: UserSummary) => user.id === payload.userId && (user.presence !== payload.presence || user.lastSeenAt !== payload.lastSeenAt)
          ? { ...user, presence: payload.presence, lastSeenAt: payload.lastSeenAt } : user;
        updateBootstrap((current) => ({
          friends: mapChanged(current.friends, (entry) => {
            const user = updateUser(entry.user);
            return user === entry.user ? entry : { ...entry, user };
          }),
          conversations: mapChanged(current.conversations, (item) => {
            const participants = mapChanged(item.participants, updateUser);
            return participants === item.participants ? item : { ...item, participants };
          }),
          channels: mapChanged(current.channels, (item) => {
            const connectedMembers = mapChanged(item.connectedMembers, updateUser);
            return connectedMembers === item.connectedMembers ? item : { ...item, connectedMembers };
          }),
        }), false);
        break;
      }
      case "read:updated": {
        if (!payload.markedUnread) store.setState((current) => updateRead(current, payload.streamId, payload.userId, payload.sequence));
        if (payload.userId === bootstrap.me.id) updateBootstrap((current) => ({
          conversations: mapChanged(current.conversations, (item) => {
            if (item.id !== payload.streamId) return item;
            if (payload.markedUnread) return item.unreadCount > 0 ? item : { ...item, unreadCount: 1 };
            const latest = state.messagesByStream[`conversation:${item.id}`]?.find((row) => row.id === item.lastMessage?.id);
            return latest && latest.sequence <= payload.sequence && item.unreadCount > 0
              ? { ...item, unreadCount: 0, mentionCount: 0 } : item;
          }),
        }));
        break;
      }
      case "call:updated": hooks.onCall(payload); break;
      case "typing:updated": {
        if (payload.userId === bootstrap.me.id) break;
        const ids = state.typingByStream[payload.streamId] ?? [];
        if (ids.includes(payload.userId) === payload.typing) break;
        store.setState({ typingByStream: { ...state.typingByStream, [payload.streamId]: payload.typing ? [...ids, payload.userId] : ids.filter((id) => id !== payload.userId) } });
        break;
      }
    }
  };

  const receive = (event: DurableEventEnvelope) => {
    if (!usable() || !event || !Number.isSafeInteger(event.cursor) || event.cursor <= cursor.current) return;
    receivedEnvelope = true;
    if (buffering) { buffering.push(event); return; }
    const decoded = decode(event.name, event.payload);
    if (decoded) cursor.current = applyEnvelope(event, cursor.current, () => reduce({ ...decoded, cursor: event.cursor } as ProjectedEvent));
    else if (typeof event.name === "string" && event.payload && typeof event.payload === "object") {
      // New event types can be added without breaking older clients. Known
      // malformed payloads are contained by the same boundary.
      cursor.current = applyEnvelope(event, cursor.current, () => undefined);
    }
  };
  const legacy = (name: string, payload: unknown) => {
    if (!usable()) return;
    if (name === "sync:ready" && !receivedEnvelope) {
      const next = (payload as { cursor?: number } | null)?.cursor;
      if (next !== undefined && Number.isSafeInteger(next)) cursor.current = Math.max(cursor.current, next);
      return;
    }
    const decoded = decode(name, payload);
    if (decoded) reduce(decoded);
  };
  socket.on("sync:event", receive);
  // onAny excludes acknowledgement callbacks and serves older servers plus
  // the current server's intentionally ephemeral typing and presence events.
  if (socket.onAny) socket.onAny(legacy);
  return {
    resume(onRejected: () => void) {
      buffering = [];
      socket.emit("sync:resume", { cursor: cursor.current }, (accepted) => {
        if (!usable() || !buffering) return;
        const pending = buffering;
        buffering = null;
        pending.sort((a, b) => a.cursor - b.cursor).forEach(receive);
        if (!accepted) onRejected();
      });
    },
    dispose() {
      live = false;
      buffering = null;
      socket.off("sync:event", receive);
      socket.offAny?.(legacy);
    },
  };
}

function applyKnownChanges(row: Message, state: AppState) {
  const deletedAt = state.deletedByStream[`${row.streamKind}:${row.streamId}`]?.[row.id];
  if (deletedAt && !row.deletedAt) return { ...row, deletedAt, editedAt: null, pinnedAt: null, text: "", attachments: [], reactions: [] };
  const updates = row.attachments.map((item) => state.attachmentUpdates[item.id]).filter((item): item is AttachmentLifecycleUpdate => Boolean(item));
  return updates.reduce(applyAttachment, row);
}

export function mergeMessagePage(page: Message[], current: Message[], state: AppState) {
  return mapChanged(mergeMessages([...page, ...current].filter((row) => !state.hiddenMessages[row.id])), (row) => applyKnownChanges(row, state));
}
