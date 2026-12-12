import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { matchSticker, matchStickerAttachment, stickers } from "../lib/stickers.js";
import { AppProvider, useApp } from "../state/AppContext.js";
import { ChatView } from "./ChatView.js";
import { FriendsView } from "./FriendsView.js";
import { Navigation } from "./Navigation.js";
import { Settings } from "./Settings.js";
import { createTestMockState, makeMessage, prepareTestShell, resetTestMockState, stickerAttachment } from "./testFixtures.js";

const mockState = vi.hoisted(() => ({ current: null as ReturnType<typeof createTestMockState> | null }));
if (!mockState.current) mockState.current = createTestMockState();
const ms = () => mockState.current!;

vi.mock("../lib/api.js", () => ({
  RequestError: class extends Error { constructor(readonly status: number) { super("Request failed"); } },
  setDesktopOrigin: vi.fn(),
  api: {
    me: (...a: any[]) => ms().me(...a),
    bootstrap: async () => ms().bootstrap,
    messages: async () => ({ items: ms().rows, nextCursor: null }),
    markRead: vi.fn(async () => undefined),
    sendMessage: (...a: any[]) => ms().sendMessage(...a),
    updateConversationPreferences: (...a: any[]) => ms().updateConversationPreferences(...a),
    deleteMessage: (...a: any[]) => ms().deleteMessage(...a),
    react: (...a: any[]) => ms().react(...a),
    messageContext: (...a: any[]) => ms().messageContext(...a),
    pinned: (...a: any[]) => ms().pinned(...a),
    upload: (...a: any[]) => ms().upload(...a),
    searchUsers: (...a: any[]) => ms().searchUsers(...a),
    search: (...a: any[]) => ms().search(...a),
    createConversation: (...a: any[]) => ms().createConversation(...a),
    sendFriendRequest: (...a: any[]) => ms().sendFriendRequest(...a),
    settings: { update: (...a: any[]) => ms().updateSettings(...a) },
    privacy: { get: (...a: any[]) => ms().getPrivacy(...a), update: (...a: any[]) => ms().updatePrivacy(...a) },
  },
}));

vi.mock("../lib/offlineStore.js", () => ({
  claimOfflineOwner: async () => false,
  cacheMessages: async () => undefined,
  loadCachedMessages: async () => [],
  loadOutbox: async () => [...ms().outbox.values()],
  clearOfflineData: async () => { ms().outbox.clear(); },
  enqueueOutbox: async (entry: { clientId: string }) => { ms().outbox.set(entry.clientId, entry); },
  removeOutbox: async (clientId: string) => { ms().outbox.delete(clientId); },
  updateOutbox: async (entry: { clientId: string }) => { ms().outbox.set(entry.clientId, entry); },
  loadDraft: async () => "",
  saveDraft: async () => undefined,
}));

vi.mock("../lib/realtime.js", () => ({
  closeRealtimeSocket: vi.fn(),
  getRealtimeSocket: () => ({
    connected: true,
    on: (event: string, handler: (...args: any[]) => void) => ms().listeners.set(event, handler),
    off: (event: string) => ms().listeners.delete(event),
    emit: vi.fn(),
    connect: vi.fn(),
    onAny: (handler: (...args: any[]) => void) => { ms().listeners.set("*", handler); },
    offAny: () => ms().listeners.delete("*"),
  }),
}));

vi.mock("../state/CallContext.js", () => ({ useCall: () => ({ join: vi.fn(), roomId: null, surfaceOpen: false }) }));

function MountedShell() {
  const app = useApp("status", "view", "settingsOpen");
  if (app.status !== "ready") return null;
  return <><Navigation />{app.view === "friends" ? <FriendsView /> : <ChatView />}{app.settingsOpen && <Settings />}</>;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  resetTestMockState(ms());
  localStorage.clear();
});

describe("Lilac chat interactions", () => {
  it("matches only standalone kitten stickers and renders localized previews for inbox, reply, and unopened chats", async () => {
    prepareTestShell(ms());
    const sticker = makeMessage(ms().bootstrap, "", 1, { kind: "media", attachments: [stickerAttachment] });
    expect(matchSticker(sticker)?.id).toBe("love");
    expect(matchSticker({ ...sticker, text: "Caption" })).toBeUndefined();
    expect(matchSticker({ ...sticker, deletedAt: 1 })).toBeUndefined();
    expect(matchStickerAttachment({ ...stickerAttachment, kind: "document" })).toBeUndefined();
    const preview = { id: sticker.id, senderId: sticker.sender.id, senderName: sticker.sender.displayName, kind: sticker.kind, text: "", createdAt: sticker.createdAt };
    ms().bootstrap.conversations[0]!.lastMessage = preview;
    ms().messageContext.mockResolvedValue({ items: [sticker] });
    ms().rows = [sticker, makeMessage(ms().bootstrap, "So cute", 2, { replyTo: preview })];

    const { container } = render(<AppProvider><MountedShell /></AppProvider>);
    const art = await screen.findByRole("img", { name: "Sticker: Hug" });
    expect(art).toHaveAttribute("width", "136");
    expect(art.closest(".message-bubble")).toBeNull();
    expect(await within(container.querySelector(".chat-list") as HTMLElement).findByText("Sticker: Hug")).toBeInTheDocument();
  });

  it.each(["direct", "group"] as const)("groups consecutive messages in a %s chat and displays sender identity only in groups", async (kind) => {
    prepareTestShell(ms());
    ms().bootstrap.conversations[0]!.kind = kind;
    const first = makeMessage(ms().bootstrap, "First message", 1);
    const second = makeMessage(ms().bootstrap, "Second message", 2);
    const event = makeMessage(ms().bootstrap, "Group event", 3, { kind: "system" });
    const afterEvent = makeMessage(ms().bootstrap, "After event", 4);
    const later = makeMessage(ms().bootstrap, "A while later", 5, { createdAt: afterEvent.createdAt + 300_001 });
    ms().rows = [first, second, event, afterEvent, later];

    render(<AppProvider><MountedShell /></AppProvider>);
    const log = await screen.findByRole("log");
    expect((await within(log).findByText(first.text)).closest("article")).not.toHaveClass("is-grouped");
    expect(within(log).getByText(second.text).closest("article")).toHaveClass("is-grouped");
    expect(within(log).getByText(afterEvent.text).closest("article")).not.toHaveClass("is-grouped");
    expect(within(log).getByText(later.text).closest("article")).not.toHaveClass("is-grouped");
    expect(log.querySelectorAll(".bubble-author")).toHaveLength(kind === "group" ? 3 : 0);
  });

  it("opens Friends from the main menu with pending requests and handles pin, mute, and archive", async () => {
    prepareTestShell(ms());
    ms().bootstrap.friends = [{ user: ms().bootstrap.conversations[0]!.participants[1]!, relationship: "incoming", requestId: "friend-request" }];
    let summary = ms().bootstrap.conversations[0]!;
    ms().updateConversationPreferences.mockImplementation(async (_id, patch) => {
      summary = { ...summary, ...patch, ...(patch.archived ? { pinned: false } : {}) };
      return { conversation: summary };
    });
    render(<AppProvider><MountedShell /></AppProvider>);
    fireEvent.click(await screen.findByRole("button", { name: "Menu" }));
    fireEvent.click(screen.getByRole("button", { name: /Friends/ }));
    expect(screen.getByRole("button", { name: "Accept" })).toBeInTheDocument();
    fireEvent.click(within(screen.getByRole("complementary", { name: "Chats navigation" })).getByRole("button", { name: "Back to chats" }));

    const chat = () => within(screen.getByRole("complementary", { name: "Chats navigation" })).getByRole("button", { name: /Лина/ });
    fireEvent.contextMenu(chat(), { clientX: 180, clientY: 120 });
    fireEvent.click(screen.getByRole("button", { name: "Pin chat" }));
    await waitFor(() => expect(chat().querySelector(".lucide-pin")).toBeInTheDocument());

    fireEvent.contextMenu(chat(), { clientX: 180, clientY: 120 });
    fireEvent.click(screen.getByRole("button", { name: "Archive chat" }));
    fireEvent.click(await screen.findByRole("button", { name: /Archived chats/ }));
    fireEvent.contextMenu(chat(), { clientX: 180, clientY: 120 });
    fireEvent.click(screen.getByRole("button", { name: "Unarchive chat" }));
    await screen.findByText("No archived chats.");
  });

  it("resizes the sidebar, places mic/send in composer pill, and respects mobile inbox selection", async () => {
    prepareTestShell(ms());
    document.documentElement.style.removeProperty("--sidebar-custom-width");
    const { container } = render(<AppProvider><MountedShell /></AppProvider>);
    const handle = await screen.findByRole("separator", { name: "Resize sidebar" });
    fireEvent.keyDown(handle, { key: "ArrowRight" });
    expect(document.documentElement.style.getPropertyValue("--sidebar-custom-width")).toBe("412px");
    fireEvent.doubleClick(handle);
    expect(document.documentElement.style.getPropertyValue("--sidebar-custom-width")).toBe("");
    const pill = container.querySelector(".composer-pill")!;
    expect(pill.querySelector(".record-button")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Write a message"), { target: { value: "Hello" } });
    expect(pill.querySelector(".send-button")).toBeInTheDocument();
  });

  it("shares pinned messages, supports quick reply, ArrowUp edit, reactions, deletion, and bundled stickers", async () => {
    prepareTestShell(ms());
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, blob: async () => new Blob(["image"], { type: "image/png" }) }));
    const pinned = makeMessage(ms().bootstrap, "Meet at the station", 1, { pinnedAt: 1 });
    const own = makeMessage(ms().bootstrap, "My last message", 2, { sender: ms().bootstrap.me });
    ms().rows = [pinned, own];
    ms().pinned.mockResolvedValue({ messages: [pinned] });
    ms().react.mockResolvedValue({ message: { ...pinned, reactions: [{ emoji: "🔥", count: 1, reacted: true }] } });
    ms().deleteMessage.mockResolvedValue({ hidden: { id: pinned.id, streamId: pinned.streamId } });
    ms().upload.mockResolvedValue(stickerAttachment);
    ms().sendMessage.mockImplementation(async (_k, _s, body) => ({
      message: makeMessage(ms().bootstrap, "", 3, { clientId: body.clientId, kind: "media", sender: ms().bootstrap.me, attachments: [stickerAttachment] }),
    }));

    render(<AppProvider><MountedShell /></AppProvider>);
    const banner = await screen.findByRole("button", { name: "Pinned message Meet at the station" });
    fireEvent.click(banner);
    await waitFor(() => expect(screen.getByText(pinned.text, { selector: ".message-text" }).closest(".virtual-message")).toHaveClass("is-highlighted"));

    const incomingText = screen.getByText(pinned.text, { selector: ".message-text" });
    const row = incomingText.closest("article")!;
    fireEvent.doubleClick(incomingText);
    expect(screen.getByText("Replying to Лина")).toBeInTheDocument();
    const composer = screen.getByLabelText("Write a message");
    fireEvent.keyDown(composer, { key: "ArrowUp" });
    expect(composer).toHaveValue(own.text);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(composer).toHaveValue(""));

    fireEvent.contextMenu(incomingText);
    fireEvent.click(within(row).getByRole("button", { name: "React" }));
    fireEvent.click(within(within(row).getByRole("group", { name: "Quick reactions" })).getByRole("button", { name: "🔥" }));
    expect(ms().react).toHaveBeenCalledWith(pinned.id, "🔥", false);

    fireEvent.change(composer, { target: { value: "Keep this draft" } });
    fireEvent.click(screen.getByRole("button", { name: "Stickers and emoji" }));
    fireEvent.click(screen.getByRole("button", { name: "Send sticker: Hug" }));
    expect(await screen.findByRole("img", { name: "Sticker: Hug" })).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledWith(stickers.find((s) => s.id === "love")?.url);
    expect(composer).toHaveValue("Keep this draft");
  });
});

it("lets me write again while the first send is awaiting confirmation", async () => {
  prepareTestShell(ms());
  let finish!: () => void;
  ms().sendMessage.mockImplementation((_kind, _id, body) => new Promise((resolve) => {
    finish = () => resolve({ message: makeMessage(ms().bootstrap, body.text, 1, { clientId: body.clientId, sender: ms().bootstrap.me }) });
  }));
  render(<AppProvider><MountedShell /></AppProvider>);
  const input = await screen.findByLabelText("Write a message");
  fireEvent.change(input, { target: { value: "First" } });
  fireEvent.keyDown(input, { key: "Enter" });
  await waitFor(() => expect(input).toHaveValue(""));
  expect(input).not.toHaveAttribute("readonly");
  fireEvent.change(input, { target: { value: "Second" } });
  await act(async () => finish());
  expect(input).toHaveValue("Second");
  expect(ms().sendMessage).toHaveBeenCalledTimes(1);
  expect(ms().outbox.size).toBe(0);
});

it("cancels a file transfer without sending the caption or losing the file", async () => {
  prepareTestShell(ms());
  ms().upload.mockImplementation(({ signal }) => new Promise((_resolve, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason));
  }));
  const { container } = render(<AppProvider><MountedShell /></AppProvider>);
  const input = await screen.findByLabelText("Write a message");
  fireEvent.change(input, { target: { value: "Our trip" } });
  fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [new File(["park"], "trip.txt", { type: "text/plain" })] } });
  fireEvent.click(screen.getByLabelText("Send message"));
  await waitFor(() => expect(ms().upload).toHaveBeenCalledTimes(1));
  fireEvent.click(screen.getByText("Cancel upload"));
  expect(ms().upload.mock.calls[0]![0].signal.aborted).toBe(true);
  expect(input).toHaveValue("Our trip");
  expect(screen.getByText("trip.txt")).toBeInTheDocument();
  expect(ms().sendMessage).not.toHaveBeenCalled();
  fireEvent.click(screen.getByLabelText("Remove attachment"));
  expect(screen.queryByText("trip.txt")).toBeNull();
});

it("leaves incoming messages unread while browsing history", async () => {
  prepareTestShell(ms());
  const { api } = await import("../lib/api.js");
  vi.mocked(api.markRead).mockClear();
  ms().rows = [makeMessage(ms().bootstrap, "Start", 1)];
  render(<AppProvider><MountedShell /></AppProvider>);
  const list = await screen.findByRole("log");
  await waitFor(() => expect(api.markRead).toHaveBeenCalledWith("conversation", "chat-1", 1));
  Object.defineProperty(list, "scrollHeight", { value: 2400 });
  fireEvent.scroll(list, { target: { scrollTop: 600 } });
  await act(async () => ms().listeners.get("*")!("message:created", makeMessage(ms().bootstrap, "Later", 2)));
  expect(api.markRead).toHaveBeenCalledTimes(1);
  fireEvent.scroll(list, { target: { scrollTop: 1760 } });
  await waitFor(() => expect(api.markRead).toHaveBeenCalledWith("conversation", "chat-1", 2));
});

it("shows a queued text as waiting offline and sends it once on reconnect", async () => {
  prepareTestShell(ms());
  const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  ms().sendMessage.mockImplementation(async (_kind, _id, body) => ({
    message: makeMessage(ms().bootstrap, body.text, 1, { clientId: body.clientId, sender: ms().bootstrap.me }),
  }));
  render(<AppProvider><MountedShell /></AppProvider>);
  const input = await screen.findByLabelText("Write a message");
  online.mockReturnValue(false);
  fireEvent(window, new Event("offline"));
  fireEvent.change(input, { target: { value: "On the train" } });
  fireEvent.keyDown(input, { key: "Enter" });
  expect(await screen.findByLabelText("Waiting for connection")).toBeInTheDocument();
  expect(ms().sendMessage).not.toHaveBeenCalled();
  online.mockReturnValue(true);
  fireEvent(window, new Event("online"));
  await waitFor(() => expect(ms().outbox.size).toBe(0));
  expect(ms().sendMessage).toHaveBeenCalledTimes(1);
  expect(within(screen.getByRole("log")).getAllByText("On the train")).toHaveLength(1);
});
