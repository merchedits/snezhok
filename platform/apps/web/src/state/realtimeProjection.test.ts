import { describe, expect, it, vi } from "vitest";
import type { Attachment, BootstrapPayload, DurableEventEnvelope, Message } from "@snezhok/contracts";
import type { AppSocket } from "../lib/realtime.js";
import { applyEnvelope, connectProjection, mergeMessagePage } from "./realtimeProjection.js";
import { createAppStore, hasRead } from "./store.js";

vi.mock("../lib/offlineStore.js", () => ({ cacheMessages: vi.fn(), loadCachedMessages: async () => [], removeOutbox: async () => undefined }));

function harness() {
  const store = createAppStore();
  const attachment = { id: "attachment", status: "processing", thumbnailUrl: null } as Attachment;
  const message = {
    id: "message", streamId: "chat", streamKind: "conversation", sender: { id: "me", username: "me", displayName: "Me", avatarUrl: null, avatarColor: "#6437f5", bio: "", statusText: "", presence: "online", lastSeenAt: 0 }, sequence: 5,
    createdAt: 1, kind: "text", replyTo: null, deletedAt: null, editedAt: null, pinnedAt: null, text: "hello", attachments: [attachment], reactions: [],
  } as Message;
  const bootstrap = { me: { id: "me" }, eventCursor: 1, conversations: [], friends: [], channels: [], settings: {} } as unknown as BootstrapPayload;
  store.setState({ bootstrap, messagesByStream: { "conversation:chat": [message] } });
  const cursor = { current: 1 };
  let deliver!: (event: DurableEventEnvelope) => void;
  let legacy!: (name: string, payload: unknown) => void;
  let acknowledge!: (accepted: boolean) => void;
  const socket = {
    on: (_event: string, handler: typeof deliver) => { deliver = handler; },
    onAny: (handler: typeof legacy) => { legacy = handler; },
    emit: (_event: string, _payload: unknown, callback: typeof acknowledge) => { acknowledge = callback; },
    off: vi.fn(), offAny: vi.fn(),
  } as unknown as AppSocket;
  const projection = connectProjection(socket, store, cursor, { active: () => true, onCall: vi.fn(), onMessage: vi.fn() });
  const row = () => store.getState().messagesByStream["conversation:chat"]![0]!;
  return { store, row, message, attachment, cursor, projection, send: deliver, legacy, ack: (accepted: boolean) => acknowledge(accepted) };
}

describe("realtime envelopes", () => {
  it("commits the cursor only after a reducer succeeds", () => {
    const envelope: DurableEventEnvelope = { cursor: 3, name: "friend:removed", payload: { userId: "other" } };
    let cursor = 1;
    expect(() => { cursor = applyEnvelope(envelope, cursor, () => { throw Error("reduction failed"); }); }).toThrow("reduction failed");
    expect(cursor).toBe(1);
    cursor = applyEnvelope(envelope, cursor, () => { expect(cursor).toBe(1); });
    expect(cursor).toBe(3);
    expect(applyEnvelope({ ...envelope, cursor: 2 }, cursor, vi.fn(() => { throw Error("stale cursor"); }))).toBe(3);
  });

  it("orders interleaved replay, applies attachment and read updates, and rejects stale cursors", () => {
    const { cursor, projection, send, ack, row, store, message, attachment, legacy } = harness();
    projection.resume(vi.fn());
    send({ cursor: 5, name: "read:updated", payload: { streamId: "chat", userId: "peer", sequence: 5 } });
    send({ cursor: 3, name: "attachment:updated", payload: { id: attachment.id, updatedAt: 10, status: "ready",
      attachment: { ...attachment, thumbnailUrl: "/thumb", waveform: [0.2, 0.4] } } });
    expect(cursor.current).toBe(1);
    expect(hasRead(store.getState(), row())).toBe(false);
    ack(true);
    expect(cursor.current).toBe(5);
    expect(hasRead(store.getState(), row())).toBe(true);
    expect(row().attachments[0]).toMatchObject({ status: "ready", thumbnailUrl: "/thumb", waveform: [0.2, 0.4] });
    expect(mergeMessagePage([message], [], store.getState())[0]!.attachments[0]?.status).toBe("ready");
    send({ cursor: 4, name: "message:deleted", payload: { id: "message", streamId: "chat", deletedAt: 25 } });
    expect(cursor.current).toBe(5);
    expect(row().text).toBe("hello");
    legacy("read:updated", { streamId: "chat", userId: "peer", sequence: 1 });
    legacy("sync:ready", { cursor: 100 });
    expect(hasRead(store.getState(), row())).toBe(true);
    expect(cursor.current).toBe(5);
    projection.dispose();
  });

  it("retains legacy deletion semantics and prevents stale history from resurrecting a message", () => {
    const { row, store, message, legacy, cursor } = harness();
    legacy("message:deleted", { id: "message", streamId: "chat", deletedAt: 30 });
    legacy("sync:ready", { cursor: 2 });
    expect(cursor.current).toBe(2);
    expect(row()).toMatchObject({ deletedAt: 30, text: "", attachments: [] });
    expect(mergeMessagePage([message], [], store.getState())[0]).toMatchObject({ deletedAt: 30 });
  });

  it("preserves live peer online presence across conversation:updated envelopes", () => {
    const { store, send, legacy } = harness();
    const peer = {
      id: "bob", username: "bob", displayName: "Bob", avatarUrl: null, avatarColor: "#6437f5",
      bio: "", statusText: "", presence: "offline" as const, lastSeenAt: 0,
    };
    const convo = {
      id: "chat", kind: "direct" as const, title: "Bob", avatarUrl: null, saved: false,
      participants: [peer], unreadCount: 0, mentionCount: 0, pinned: false, archived: false, muted: false,
      lastMessage: null, updatedAt: 10,
    };
    store.setState((s) => ({ bootstrap: { ...s.bootstrap!, conversations: [convo] } }));
    legacy("presence:updated", { userId: "bob", presence: "online", lastSeenAt: 500 });
    expect(store.getState().bootstrap!.conversations[0]!.participants[0]!.presence).toBe("online");

    send({ cursor: 2, name: "conversation:updated", payload: { ...convo, updatedAt: 600, participants: [{ ...peer, presence: "offline", lastSeenAt: 0 }] } });
    expect(store.getState().bootstrap!.conversations[0]!.participants[0]!.presence).toBe("online");
  });
});
