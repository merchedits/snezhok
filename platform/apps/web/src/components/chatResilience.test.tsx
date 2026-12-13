import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Attachment } from "@snezhok/contracts";
import { App } from "../App.js";
import { AppProvider } from "../state/AppContext.js";
import { createTestMockState, makeMessage, prepareTestShell, resetTestMockState } from "./testFixtures.js";

const mockState = vi.hoisted(() => ({
  current: null as ReturnType<typeof createTestMockState> | null,
  call: {
    join: vi.fn(),
    leave: vi.fn(),
    setSurfaceOpen: vi.fn(),
    toggleMute: vi.fn(),
    toggleCamera: vi.fn(),
    toggleScreen: vi.fn(),
    acceptIncoming: vi.fn(),
    declineIncoming: vi.fn(),
    status: "idle" as "idle" | "connecting" | "connected",
    roomId: null as string | null,
    title: "",
    muted: false,
    camera: false,
    screen: false,
    surfaceOpen: false,
    connectedAt: null as number | null,
    participants: [],
    incoming: null,
  },
}));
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

vi.mock("../state/CallContext.js", () => ({ useCall: () => mockState.call }));

function makeFileAttachment(id: string, filename: string): Attachment {
  return {
    id, ownerId: "me", kind: "document", filename, mimeType: "text/plain", bytes: 12,
    width: null, height: null, durationMs: null, quality: "original",
    url: `/uploads/${id}`, thumbnailUrl: null, checksum: id,
  };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  resetTestMockState(ms());
  mockState.call.status = "idle";
  mockState.call.roomId = null;
  mockState.call.title = "";
  mockState.call.surfaceOpen = false;
  mockState.call.connectedAt = null;
  localStorage.clear();
});

describe("Chat resilience and call chrome", () => {
  it("preserves succeeded uploads on partial failure and retries only the failed file in order", async () => {
    prepareTestShell(ms());
    const att1 = makeFileAttachment("att-1", "first.txt");
    const att2 = makeFileAttachment("att-2", "second.txt");
    let secondAttempts = 0;
    ms().upload.mockImplementation(async ({ file }: { file: File }) => {
      if (file.name === "first.txt") return att1;
      secondAttempts += 1;
      if (secondAttempts === 1) throw new Error("Temporary upload failure");
      return att2;
    });
    ms().sendMessage.mockImplementation(async (_k, _s, body) => ({
      message: makeMessage(ms().bootstrap, body.text, 1, {
        clientId: body.clientId,
        kind: body.kind,
        sender: ms().bootstrap.me,
        attachments: [att1, att2],
      }),
    }));

    const { container } = render(<AppProvider><App /></AppProvider>);
    await screen.findByLabelText("Write a message");
    const files = [
      new File(["one"], "first.txt", { type: "text/plain" }),
      new File(["two"], "second.txt", { type: "text/plain" }),
    ];
    fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files } });
    fireEvent.click(screen.getByLabelText("Send message"));

    expect(await screen.findByText("Uploaded")).toBeInTheDocument();
    const retryBtn = await screen.findByRole("button", { name: "Retry" });
    expect(ms().sendMessage).not.toHaveBeenCalled();
    expect(ms().upload).toHaveBeenCalledTimes(2);

    fireEvent.click(retryBtn);
    await waitFor(() => expect(screen.getAllByText("Uploaded")).toHaveLength(2));
    expect(ms().upload).toHaveBeenCalledTimes(3);

    fireEvent.click(screen.getByLabelText("Send message"));
    await waitFor(() => expect(ms().sendMessage).toHaveBeenCalledTimes(1));
    expect(ms().upload).toHaveBeenCalledTimes(3);
    expect(ms().sendMessage.mock.calls[0]![2].attachmentIds).toEqual(["att-1", "att-2"]);
  });

  it("locks the reply target when sending an upload even if reply is cleared mid-upload", async () => {
    prepareTestShell(ms());
    const original = makeMessage(ms().bootstrap, "Reply target", 1);
    ms().rows = [original];
    const att = makeFileAttachment("att-reply", "note.txt");
    let finishUpload!: (value: Attachment) => void;
    ms().upload.mockImplementation(() => new Promise<Attachment>((resolve) => { finishUpload = resolve; }));
    ms().sendMessage.mockImplementation(async (_k, _s, body) => ({
      message: makeMessage(ms().bootstrap, body.text, 2, {
        clientId: body.clientId,
        kind: body.kind,
        sender: ms().bootstrap.me,
        attachments: [att],
      }),
    }));

    const { container } = render(<AppProvider><App /></AppProvider>);
    const targetText = await screen.findByText("Reply target", { selector: ".message-text" });
    fireEvent.doubleClick(targetText);
    expect(screen.getByText("Replying to Лина")).toBeInTheDocument();

    fireEvent.change(container.querySelector('input[type="file"]')!, {
      target: { files: [new File(["hello"], "note.txt", { type: "text/plain" })] },
    });
    fireEvent.click(screen.getByLabelText("Send message"));
    await waitFor(() => expect(ms().upload).toHaveBeenCalledTimes(1));

    // User cancels reply while the file upload is still in flight.
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByText("Replying to Лина")).toBeNull();

    await act(async () => finishUpload(att));
    await waitFor(() => expect(ms().sendMessage).toHaveBeenCalledTimes(1));
    expect(ms().sendMessage.mock.calls[0]![2].replyToId).toBe(original.id);
  });

  it("shows a non-contiguous gap banner and withholds premature markRead when jumping to distant older history", async () => {
    prepareTestShell(ms());
    const { api } = await import("../lib/api.js");
    vi.mocked(api.markRead).mockClear();

    const oldTarget = makeMessage(ms().bootstrap, "Ancient message", 5);
    const latest = makeMessage(ms().bootstrap, "Recent message", 120);
    ms().rows = [latest];
    ms().pinned.mockResolvedValue({ messages: [oldTarget] });
    ms().messageContext.mockResolvedValue({ items: [oldTarget] });

    render(<AppProvider><App /></AppProvider>);
    const log = await screen.findByRole("log");
    await waitFor(() => expect(api.markRead).toHaveBeenCalledWith("conversation", "chat-1", 120));

    // Simulate a tall scrollable list where jumping to older history lands away from bottom.
    Object.defineProperty(log, "scrollHeight", { value: 3000, configurable: true });
    Object.defineProperty(log, "clientHeight", { value: 600, configurable: true });
    Object.defineProperty(log, "scrollTop", { value: 120, writable: true, configurable: true });

    const banner = await screen.findByRole("button", { name: "Pinned message Ancient message" });
    fireEvent.click(banner);

    expect(await screen.findByText("Some earlier messages are hidden")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Return to latest" })).toBeInTheDocument();

    // A newer message arrives while browsing jumped history: must NOT be marked read.
    await act(async () => ms().listeners.get("*")!("message:created", makeMessage(ms().bootstrap, "Brand new", 121)));
    expect(api.markRead).toHaveBeenCalledTimes(1);
  });

  it("does not abort an in-flight jump when an unrelated scrollend fires during lookup", async () => {
    prepareTestShell(ms());
    const { api } = await import("../lib/api.js");
    vi.mocked(api.markRead).mockClear();

    const oldTarget = makeMessage(ms().bootstrap, "Delayed target", 10);
    const latest = makeMessage(ms().bootstrap, "Latest row", 120);
    let resolveContext!: (value: { items: ReturnType<typeof makeMessage>[] }) => void;
    ms().rows = [latest];
    ms().pinned.mockResolvedValue({ messages: [oldTarget] });
    ms().messageContext.mockImplementation(() => new Promise((resolve) => { resolveContext = resolve; }));

    render(<AppProvider><App /></AppProvider>);
    const log = await screen.findByRole("log");
    await waitFor(() => expect(api.markRead).toHaveBeenCalledTimes(1));

    fireEvent.click(await screen.findByRole("button", { name: "Pinned message Delayed target" }));
    // Unrelated scrollend during network lookup must NOT finish or cancel the jump.
    fireEvent(log, new Event("scrollend"));
    await act(async () => ms().listeners.get("*")!("message:created", makeMessage(ms().bootstrap, "Incoming during lookup", 121)));
    expect(api.markRead).toHaveBeenCalledTimes(1);

    await act(async () => resolveContext({ items: [oldTarget] }));
    expect(await screen.findByText("Delayed target", { selector: ".message-text" })).toBeInTheDocument();
  });

  it("cancels an active retry without flashing a failure toast", async () => {
    prepareTestShell(ms());
    let attempt = 0;
    ms().upload.mockImplementation(({ signal }: { signal: AbortSignal }) => {
      attempt += 1;
      if (attempt === 1) return Promise.reject(new Error("First failure"));
      return new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
    });

    const { container } = render(<AppProvider><App /></AppProvider>);
    await screen.findByLabelText("Write a message");
    fireEvent.change(container.querySelector('input[type="file"]')!, {
      target: { files: [new File(["doc"], "doc.txt", { type: "text/plain" })] },
    });
    fireEvent.click(screen.getByLabelText("Send message"));
    const retryBtn = await screen.findByRole("button", { name: "Retry" });
    const dismissToast = screen.queryByRole("button", { name: "Dismiss" });
    if (dismissToast) fireEvent.click(dismissToast);
    expect(screen.queryByText("Upload failed. Retry.")).toBeNull();

    fireEvent.click(retryBtn);
    await waitFor(() => expect(ms().upload).toHaveBeenCalledTimes(2));
    fireEvent.click(screen.getByText("Cancel upload"));

    await waitFor(() => expect(screen.getByLabelText("Send message")).not.toBeDisabled());
    expect(screen.queryByText("Upload failed. Retry.")).toBeNull();
  });

  it("mounts only one CompactCallBar and labels same-chat call actions as Return to call", async () => {
    prepareTestShell(ms());
    mockState.call.status = "connected";
    mockState.call.roomId = "chat-1";
    mockState.call.title = "Лина";
    mockState.call.surfaceOpen = false;
    mockState.call.connectedAt = Date.now() - 5_000;

    const { container } = render(<AppProvider><App /></AppProvider>);
    await screen.findByLabelText("Write a message");
    expect(container.querySelectorAll(".compact-call-bar")).toHaveLength(1);
    const header = screen.getByRole("main").querySelector(".content-header") as HTMLElement;
    const returnButtons = within(header).getAllByRole("button", { name: "Return to call" });
    expect(returnButtons).toHaveLength(2);
    fireEvent.click(returnButtons[0]!);
    expect(mockState.call.setSurfaceOpen).toHaveBeenCalledWith(true);
  });
});
