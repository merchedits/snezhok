import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { BootstrapPayload, Message } from "@snezhok/contracts";
import { AppProvider, useApp } from "./AppContext.js";
import { ChatView } from "../components/ChatView.js";

const fixture = vi.hoisted(() => ({
  listeners: new Map<string, (...args: any[]) => void>(),
  rows: [] as Message[],
  bootstrap: {} as BootstrapPayload,
}));
vi.mock("../lib/api.js", () => ({
  RequestError: class extends Error {},
  api: {
    me: async () => fixture.bootstrap.me,
    bootstrap: async () => fixture.bootstrap,
    messages: async () => ({ items: fixture.rows, nextCursor: null }),
    markRead: async () => undefined,
  },
}));
vi.mock("../lib/offlineStore.js", () => ({
  claimOfflineOwner: async () => false, cacheMessages: async () => undefined,
  loadCachedMessages: async () => [], loadOutbox: async () => [],
  clearOfflineData: async () => undefined, enqueueOutbox: vi.fn(),
  removeOutbox: vi.fn(), updateOutbox: vi.fn(),
}));
vi.mock("../lib/realtime.js", () => ({
  closeRealtimeSocket: vi.fn(),
  getRealtimeSocket: () => ({
    on: (event: string, handler: (...args: any[]) => void) => fixture.listeners.set(event, handler),
    off: (event: string) => fixture.listeners.delete(event), emit: vi.fn(), connect: vi.fn(),
  }),
}));
vi.mock("./CallContext.js", () => ({ useCall: () => ({ join: vi.fn() }) }));
vi.mock("../components/Composer.js", () => ({ Composer: () => null }));
function ReadyChat() {
  const app = useApp();
  return app.bootstrap ? <><button onClick={() => app.setInfoOpen(!app.infoOpen)}>Toggle info</button><ChatView /></> : null;
}
it("keeps populated message rows stable during typing and shell updates", async () => {
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value), removeItem: (key: string) => storage.delete(key) });
  const viewer = { id: "viewer", displayName: "Viewer", username: "viewer" };
  const friend = { id: "friend", displayName: "Friend", username: "friend", avatarUrl: null, avatarColor: "#333333", bio: "", statusText: "", presence: "offline" as const, lastSeenAt: 0 };
  fixture.bootstrap = {
    me: viewer, conversations: [{ id: "chat", kind: "direct", title: "Friend", participants: [viewer, friend] }],
    friends: [], channels: [], servers: [], categories: [], settings: {}, eventCursor: 0,
  } as unknown as BootstrapPayload;
  let rowReads = 0;
  fixture.rows = Array.from({ length: 300 }, (_, index) => ({
    id: `message-${index}`, clientId: null, sequence: index + 1, streamId: "chat", streamKind: "conversation",
    sender: friend, kind: "text", createdAt: index * 1000, attachments: [], reactions: [], replyTo: null, editedAt: null, deletedAt: null, pinnedAt: null,
    get text() { rowReads++; return `Message ${index}`; },
  })) as Message[];
  const mounted = render(<AppProvider><ReadyChat /></AppProvider>);
  await screen.findByText("Message 299");
  await waitFor(() => expect(fixture.listeners.has("typing:updated")).toBe(true));
  rowReads = 0;
  await act(async () => fixture.listeners.get("typing:updated")!({ streamId: "chat", userId: "friend", typing: true }));
  expect(screen.getByText("Friend is typing")).toBeInTheDocument();
  const typingReads = rowReads;
  console.log(JSON.stringify({ rows: 300, typingReads }));
  expect(typingReads).toBe(0);
  rowReads = 0;
  fireEvent.click(screen.getByText("Toggle info"));
  expect(screen.getByText("Details")).toBeInTheDocument();
  expect(rowReads).toBe(0);
  mounted.unmount();
});
