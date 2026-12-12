import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Message, PrivacySettings } from "@snezhok/contracts";
import { LanguageContext } from "../lib/i18n.js";
import { AppProvider, useApp } from "../state/AppContext.js";
import { AuthScreen } from "./AuthScreen.js";
import { ChatView } from "./ChatView.js";
import { FriendsView } from "./FriendsView.js";
import { Navigation } from "./Navigation.js";
import { Settings } from "./Settings.js";
import { ConnectionNotice } from "./ui.js";
import { createTestMockState, makeBootstrap, makeMessage, prepareTestShell, resetTestMockState, stickerAttachment } from "./testFixtures.js";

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
    markRead: async () => undefined,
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

describe("Lilac shell, auth, inbox, directory, and privacy", () => {
  it("always renders the Cyrillic wordmark Снежок marked lang='ru' in both Russian and English", async () => {
    ms().me.mockRejectedValue(new Error("guest"));
    const { rerender } = render(<AppProvider><LanguageContext.Provider value="en"><AuthScreen /></LanguageContext.Provider></AppProvider>);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Снежок");
    expect(screen.getByRole("heading", { level: 1 })).toHaveAttribute("lang", "ru");
    expect(screen.getByText("Sign in to continue.")).toBeInTheDocument();

    rerender(<AppProvider><LanguageContext.Provider value="ru"><AuthScreen /></LanguageContext.Provider></AppProvider>);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Снежок");
    expect(screen.getByText("Войдите, чтобы продолжить.")).toBeInTheDocument();
  });

  it("renders the offline banner with the stock Lucide CloudOff icon in both languages", () => {
    const { container, rerender } = render(<LanguageContext.Provider value="ru"><ConnectionNotice online={false} socketConnected={false} /></LanguageContext.Provider>);
    expect(screen.getByRole("status")).toHaveTextContent("Нет сети. Текстовые сообщения отправятся после подключения.");
    expect(container.querySelector("svg.lucide-cloud-off")).toBeInTheDocument();
    rerender(<LanguageContext.Provider value="en"><ConnectionNotice online={false} socketConnected={false} /></LanguageContext.Provider>);
    expect(screen.getByRole("status")).toHaveTextContent("Offline. Text messages will send when you reconnect.");
  });

  it("keeps delivery status inside the bubble and failure controls outside and retries a failed send without duplicating it", async () => {
    const storage = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => storage.set(k, v), removeItem: (k: string) => storage.delete(k) });
    prepareTestShell(ms());
    ms().rows = [];
    let resolveRetry!: (value: { message: Message }) => void;
    ms().sendMessage.mockRejectedValueOnce(new TypeError("Failed to fetch")).mockImplementationOnce(() => new Promise((resolve) => { resolveRetry = resolve; }));

    const { container } = render(<AppProvider><MountedShell /></AppProvider>);
    await waitFor(() => expect(screen.getByText("Start the conversation")).toBeInTheDocument());

    const searchInput = screen.getByLabelText("Search chats");
    fireEvent.change(searchInput, { target: { value: "zzzz" } });
    expect(screen.queryByRole("button", { name: /Лина/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(screen.getByRole("button", { name: /Лина/ })).toHaveAttribute("aria-current", "true");

    const composer = screen.getByLabelText("Write a message");
    fireEvent.change(composer, { target: { value: "Check retry width" } });
    fireEvent.keyDown(composer, { key: "Enter" });

    await waitFor(() => expect(screen.getByText("Not sent")).toBeInTheDocument());
    const retryButton = screen.getByRole("button", { name: "Retry" });
    const bubble = container.querySelector(".message-bubble")!;
    const footer = container.querySelector(".message-failed-bar")!;
    expect(bubble.querySelector(".message-meta time")).toBeInTheDocument();
    expect(bubble.contains(footer)).toBe(false);
    expect(footer.contains(retryButton)).toBe(true);

    const sentClientId = ms().sendMessage.mock.calls[0]![2].clientId as string;
    fireEvent.click(retryButton);
    fireEvent.click(retryButton);
    await waitFor(() => expect(ms().sendMessage).toHaveBeenCalledTimes(2));

    const serverAck: Message = {
      id: "server-msg-1", clientId: sentClientId, streamId: "chat-1", streamKind: "conversation", sequence: 1,
      sender: ms().bootstrap.me, kind: "text", text: "Check retry width", replyTo: null, forwardedFrom: null,
      attachments: [], reactions: [], createdAt: Date.now(), editedAt: null, deletedAt: null, pinnedAt: null,
    };
    await act(async () => { ms().listeners.get("*")?.("message:created", serverAck); resolveRetry({ message: serverAck }); });
    await waitFor(() => expect(screen.queryByText("Not sent")).not.toBeInTheDocument());
    expect(within(screen.getByRole("log")).getAllByText("Check retry width")).toHaveLength(1);
    expect(within(screen.getByRole("log")).getByLabelText("Sent")).toBeInTheDocument();
  });

  it.each([["en", "Saved Messages", "Menu"], ["ru", "Избранное", "Меню"]] as const)(
    "opens the localized Saved Messages chat with a bookmark avatar in %s",
    async (language, title, menuLabel) => {
      prepareTestShell(ms());
      ms().bootstrap.settings.language = language;
      ms().bootstrap.conversations[1] = { ...ms().bootstrap.conversations[1]!, title: "Legacy title", saved: true };
      const { container } = render(<AppProvider><MountedShell /></AppProvider>);
      fireEvent.click(await screen.findByRole("button", { name: menuLabel }));
      fireEvent.click(within(screen.getByRole("group", { name: menuLabel })).getByRole("button", { name: title }));
      const row = container.querySelector(".chat-row.is-selected");
      expect(row).toHaveTextContent(title);
      expect(row?.querySelector(".saved-avatar .lucide-bookmark")).toBeInTheDocument();
      expect(container.querySelector(".header-identity")).toHaveTextContent(title);
    },
  );

  it("persists theme and language from the menu and opens Settings", async () => {
    prepareTestShell(ms());
    ms().updateSettings.mockImplementation(async (patch) => {
      ms().bootstrap = { ...ms().bootstrap, settings: { ...ms().bootstrap.settings, ...patch } };
      return { settings: ms().bootstrap.settings };
    });
    render(<AppProvider><MountedShell /></AppProvider>);
    fireEvent.click(await screen.findByRole("button", { name: "Menu" }));
    fireEvent.click(screen.getByRole("switch", { name: "Dark mode" }));
    await waitFor(() => expect(ms().updateSettings).toHaveBeenCalledWith({ theme: "dark" }));
    fireEvent.click(screen.getByRole("button", { name: "Toggle language" }));
    await waitFor(() => expect(ms().updateSettings).toHaveBeenCalledWith({ language: "ru" }));
    fireEvent.click(screen.getByRole("button", { name: "Настройки" }));
    expect(screen.getByRole("dialog", { name: "Настройки" })).toBeInTheDocument();
  });

  it("filters local chats and opens a direct message from global results without a friendship", async () => {
    prepareTestShell(ms());
    const peer = { ...ms().bootstrap.conversations[0]!.participants[1]!, id: "new-user", displayName: "Snow Friend", username: "snowfriend" };
    ms().searchUsers.mockResolvedValue({ users: [ms().bootstrap.me, peer] });
    ms().createConversation.mockImplementation(async () => {
      ms().bootstrap = { ...ms().bootstrap, conversations: [...ms().bootstrap.conversations, { ...ms().bootstrap.conversations[0]!, id: "new-dm", title: peer.displayName, participants: [ms().bootstrap.me, peer] }] };
      return { conversationId: "new-dm" };
    });
    render(<AppProvider><MountedShell /></AppProvider>);
    const input = await screen.findByRole("searchbox", { name: "Search chats" });
    fireEvent.change(input, { target: { value: "Лин" } });
    expect(screen.queryByRole("button", { name: /Миша/ })).not.toBeInTheDocument();
    fireEvent.change(input, { target: { value: "snow" } });
    fireEvent.click(await screen.findByRole("button", { name: /Snow Friend.*snowfriend/ }));
    expect(ms().createConversation).toHaveBeenCalledWith([peer.id]);
    await waitFor(() => expect(screen.getByRole("button", { name: /Snow Friend/ })).toHaveAttribute("aria-current", "true"));
  });

  it("offers a friend request after a denied DM and creates a named group", async () => {
    prepareTestShell(ms());
    const contact = ms().bootstrap.conversations[0]!.participants[1]!;
    const peer = { ...contact, id: "nina", displayName: "Nina Snow", username: "ninasnow" };
    ms().bootstrap.friends = [{ user: contact, relationship: "friend", requestId: "accepted-request" }];
    ms().searchUsers.mockResolvedValue({ users: [peer] });
    ms().createConversation.mockRejectedValueOnce({ status: 403 }).mockImplementationOnce(async () => {
      ms().bootstrap = { ...ms().bootstrap, conversations: [...ms().bootstrap.conversations, { ...ms().bootstrap.conversations[0]!, id: "new-group", title: "Snow day", kind: "group", participants: [ms().bootstrap.me, contact, peer] }] };
      return { conversationId: "new-group" };
    });
    ms().sendFriendRequest.mockResolvedValue({ entry: { user: peer, relationship: "outgoing", requestId: "request" } });
    render(<AppProvider><MountedShell /></AppProvider>);
    fireEvent.click(await screen.findByRole("button", { name: "New chat" }));
    fireEvent.click(screen.getByRole("button", { name: "New message" }));
    fireEvent.change(screen.getByRole("searchbox", { name: "Search people" }), { target: { value: "nina" } });
    fireEvent.click(await screen.findByRole("button", { name: /Nina Snow.*ninasnow/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("You can’t start a chat with this person.");
    fireEvent.click(screen.getByText("Add friend", { selector: "button" }));
    await waitFor(() => expect(ms().sendFriendRequest).toHaveBeenCalledWith("ninasnow"));

    fireEvent.click(within(screen.getByRole("complementary", { name: "Chats navigation" })).getByRole("button", { name: "Back to chats" }));
    fireEvent.click(screen.getByRole("button", { name: "New chat" }));
    fireEvent.click(screen.getByRole("button", { name: "New group" }));
    const dialog = within(screen.getByRole("dialog", { name: "New group" }));
    fireEvent.change(dialog.getByRole("textbox", { name: "Group name" }), { target: { value: "Snow day" } });
    fireEvent.click(dialog.getByRole("checkbox", { name: /Лина/ }));
    fireEvent.change(dialog.getByRole("textbox", { name: "Search people" }), { target: { value: "nina" } });
    fireEvent.click(await dialog.findByRole("checkbox", { name: /Nina Snow/ }));
    fireEvent.click(dialog.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "New group" })).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: /Snow day/ })).toHaveAttribute("aria-current", "true");
  });

  it("loads privacy audiences and puts media time over images vs inside caption bubbles", async () => {
    prepareTestShell(ms());
    let privacy: PrivacySettings = { directMessages: "everyone", groupInvites: "contacts", profilePhotos: "nobody" };
    ms().getPrivacy.mockResolvedValue({ privacy });
    ms().updatePrivacy.mockImplementation(async (patch) => ({ privacy: privacy = { ...privacy, ...patch } }));
    const image = { ...stickerAttachment, filename: "photo.png" };
    ms().rows = [makeMessage(ms().bootstrap, "", 1, { kind: "media", attachments: [image] }), makeMessage(ms().bootstrap, "Photo caption", 2, { kind: "media", attachments: [{ ...image, filename: "captioned.png" }] })];
    render(<AppProvider><MountedShell /></AppProvider>);
    const photo = await screen.findByRole("img", { name: "photo.png" });
    expect(photo.closest(".is-media-only")?.querySelector(".message-meta.is-overlay time")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "captioned.png" }).closest(".has-media-caption")?.querySelector(".message-text .message-meta time")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Menu" }));
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    fireEvent.click(screen.getByRole("button", { name: "Privacy and safety" }));
    const direct = await screen.findByRole("combobox", { name: "Who can message you directly" });
    fireEvent.change(direct, { target: { value: "contacts" } });
    await waitFor(() => expect(ms().updatePrivacy).toHaveBeenLastCalledWith({ directMessages: "contacts" }));
  });
});
