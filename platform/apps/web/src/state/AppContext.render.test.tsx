import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { BootstrapPayload, Message } from "@snezhok/contracts";
import { AppProvider, useApp } from "./AppContext.js";
import { Navigation } from "../components/Navigation.js";
import { ChatView } from "../components/ChatView.js";

const fixture = vi.hoisted(() => ({
  listeners: new Map<string, (...args: any[]) => void>(),
  rows: [] as Message[],
  bootstrap: {} as BootstrapPayload,
  me: vi.fn(),
  disconnect: vi.fn(),
}));
vi.mock("../lib/api.js", () => ({
  RequestError: class extends Error { constructor(readonly status: number) { super("Request failed"); } },
  api: {
    me: fixture.me,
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
    onAny: (handler: (...args: any[]) => void) => { fixture.listeners.set("*", handler); },
    offAny: () => fixture.listeners.delete("*"),
  }),
}));
vi.mock("./CallContext.js", () => ({ useCall: () => ({ join: vi.fn() }) }));
vi.mock("../components/Composer.js", () => ({ Composer: () => null }));
function ReadyChat() {
  const app = useApp();
  return app.bootstrap ? <><button onClick={() => app.setInfoOpen(!app.infoOpen)}>Toggle info</button><button onClick={() => app.setDrawerOpen(!app.drawerOpen)}>Toggle drawer</button><button onClick={() => app.announce("Test toast")}>Toast</button><Navigation /><ChatView /></> : null;
}
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  fixture.listeners.clear();
  fixture.me.mockReset();
});

it("keeps visible message and unrelated sidebar rows stable across a 320-message history", async () => {
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value), removeItem: (key: string) => storage.delete(key) });
  vi.spyOn(Element.prototype, "clientHeight", "get").mockImplementation(function (this: Element) { return this.classList.contains("message-list") ? 540 : 0; });
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(64);
  const viewer = { id: "viewer", displayName: "Viewer", username: "viewer" };
  const friend = { id: "friend", displayName: "Friend", username: "friend", avatarUrl: null, avatarColor: "#333333", bio: "", statusText: "", presence: "offline" as const, lastSeenAt: 0 };
  let unrelatedReads = 0;
  fixture.bootstrap = {
    me: viewer,
    conversations: [
      { id: "chat", kind: "direct", title: "Friend", participants: [viewer, friend], unreadCount: 0 },
      { id: "other", kind: "direct", title: "Other", participants: [viewer], unreadCount: 0 },
      { id: "quiet", kind: "direct", title: "Quiet", participants: [viewer], unreadCount: 0,
        lastMessage: {
          senderId: viewer.id,
          get text() { unrelatedReads++; return "Quiet preview"; },
          toJSON() { return { senderId: viewer.id, text: "Quiet preview" }; },
        } },
    ],
    friends: [], channels: [], servers: [], categories: [], settings: { language: "en" }, eventCursor: 0,
  } as unknown as BootstrapPayload;
  fixture.me.mockImplementation(async () => ({ user: fixture.bootstrap.me }));
  let rowReads = 0;
  fixture.rows = Array.from({ length: 320 }, (_, index) => ({
    id: `message-${index}`, clientId: null, sequence: index + 1, streamId: "chat", streamKind: "conversation",
    sender: friend, kind: "text", createdAt: index * 1000, attachments: [], reactions: [], replyTo: null, editedAt: null, deletedAt: null, pinnedAt: null,
    get text() { rowReads++; return `Message ${index}`; },
  })) as Message[];
  const mounted = render(<AppProvider><ReadyChat /></AppProvider>);
  await waitFor(() => expect(mounted.container.querySelectorAll(".virtual-message").length).toBeGreaterThan(0));
  expect(mounted.container.querySelectorAll(".virtual-message").length).toBeLessThan(40);
  await waitFor(() => expect(fixture.listeners.has("*")).toBe(true));
  const legacy = fixture.listeners.get("*")!;
  const otherMessage = { ...fixture.rows[0]!, id: "other-1", streamId: "other", text: "Other chat message" };
  rowReads = 0;
  unrelatedReads = 0;
  await act(async () => legacy("typing:updated", { streamId: "chat", userId: "friend", typing: true }));
  expect(screen.getByText("Friend is typing")).toBeInTheDocument();
  await act(async () => legacy("presence:updated", { userId: "friend", presence: "online", lastSeenAt: 123 }));
  fireEvent.click(screen.getByText("Toggle info"));
  expect(screen.getByText("Details")).toBeInTheDocument();
  fireEvent.click(screen.getByText("Toggle drawer"));
  fireEvent.click(screen.getByText("Toast"));
  await act(async () => legacy("message:created", otherMessage));
  expect(screen.getByText("Other chat message")).toBeInTheDocument();
  expect(rowReads).toBe(0);
  expect(unrelatedReads).toBe(0);
  mounted.unmount();
});

it("hydrates the cached chat before verification and clears the session on 401", async () => {
  const { cacheBootstrap } = await import("./appContextDomain.js");
  const { RequestError } = await import("../lib/api.js");
  const bootstrap = {
    me: { id: "cached" }, conversations: [], channels: [], servers: [], categories: [], friends: [], settings: {}, eventCursor: 9,
  } as unknown as BootstrapPayload;
  localStorage.clear();
  cacheBootstrap(bootstrap);
  let expire!: (error: unknown) => void;
  fixture.me.mockImplementation(() => new Promise((_, reject) => { expire = reject; }));
  function Status() { const { status, me } = useApp("status", "me"); return <span>{status}:{me?.id}</span>; }
  render(<AppProvider><Status /></AppProvider>);
  expect(screen.getByText("ready:cached")).toBeInTheDocument();
  await act(async () => expire(new RequestError(401, {})));
  expect(screen.getByText("guest:")).toBeInTheDocument();
  expect(localStorage.getItem("snezhok.v3.bootstrap")).toBeNull();
});
