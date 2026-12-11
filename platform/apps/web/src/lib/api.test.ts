import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "./api.js";

const id = "550e8400-e29b-41d4-a716-446655440000";

function jsonResponse(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
}

describe("API boundary", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("uses the concrete stream and pin mutation routes", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ message: { id } }));
    vi.stubGlobal("fetch", fetchMock);

    await api.pin(id, false);

    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toMatch(/\/api\/v1\/messages\/.*\/pin$/);
    expect(init.method).toBe("PUT");
    expect(JSON.parse(String(init.body))).toEqual({ pinned: true });
    expect(init.credentials).toBe("include");
  });

  it("sends the requested delete scope and distinguishes hide receipts from deleted messages", async () => {
    const streamId = "550e8400-e29b-41d4-a716-446655440001";
    const user = { id, username: "lina", displayName: "Lina", avatarUrl: null, avatarColor: "#a989ea", bio: "", statusText: "", presence: "online", lastSeenAt: 0 };
    const deleted = {
      id, streamId, streamKind: "conversation", sequence: 42, sender: user, kind: "text", text: "",
      attachments: [], reactions: [], replyTo: null, createdAt: 1, deletedAt: 2, editedAt: null, pinnedAt: null,
    };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ hidden: { id, streamId } }))
      .mockResolvedValueOnce(jsonResponse({ message: deleted }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(api.deleteMessage(id, "me")).resolves.toEqual({ hidden: { id, streamId } });
    await expect(api.deleteMessage(id, "everyone")).resolves.toEqual({ message: deleted });
    expect(fetchMock).toHaveBeenNthCalledWith(1, expect.stringMatching(/\/messages\/.*\?scope=me$/), expect.objectContaining({ method: "DELETE" }));
    expect(fetchMock).toHaveBeenNthCalledWith(2, expect.stringMatching(/\/messages\/.*\?scope=everyone$/), expect.objectContaining({ method: "DELETE" }));
  });

  it("uploads resumable raw chunks using server offsets", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ uploadId: id, upload: { id, offset: 0, chunkBytes: 4, expiresAt: Date.now() + 60_000 } }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(jsonResponse({ attachment: { id, filename: "note.txt" } }));
    vi.stubGlobal("fetch", fetchMock);

    await api.upload({
      file: new File(["testing"], "note.txt", { type: "text/plain" }),
      kind: "document",
      quality: "original",
      stripLocation: true,
    });

    expect(fetchMock.mock.calls[0]?.[0]).toMatch(/\/uploads\/init$/);
    const firstChunk = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(firstChunk[0]).toMatch(/\/uploads\/.*\/chunk$/);
    expect(firstChunk[1].method).toBe("PATCH");
    expect(new Headers(firstChunk[1].headers).get("upload-offset")).toBe("0");
    expect(new Headers(firstChunk[1].headers).get("Content-Type")).toBe("application/offset+octet-stream");
    expect(fetchMock.mock.calls.at(-1)?.[0]).toMatch(/\/complete$/);
  });

  it("declares recording purpose before the media worker can claim an upload", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ uploadId: id, upload: { id, offset: 0, chunkBytes: 1024, expiresAt: Date.now() + 60_000 } }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(jsonResponse({ attachment: { id, filename: "voice.webm" } }));
    vi.stubGlobal("fetch", fetchMock);

    await api.upload({ file: new File(["voice"], "voice.webm", { type: "audio/webm" }), kind: "audio", purpose: "voice", quality: "original", stripLocation: true });

    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toMatchObject({ purpose: "voice", kind: "audio" });
  });

  it("maps server creation and sends supported search scopes", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ server: { id, name: "Snow" }, channel: { id } }))
      .mockResolvedValueOnce(jsonResponse({ users: [], messages: [], files: [] }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(api.createServer("Snow")).resolves.toMatchObject({ channelId: id });
    await api.search("report", { scope: "files" });

    expect(String(fetchMock.mock.calls[1]?.[0])).toContain("scope=files");
    expect(String(fetchMock.mock.calls[1]?.[0])).not.toContain("kind=");
  });

  it("uses the global user search and live privacy endpoints", async () => {
    const privacy = { directMessages: "everyone", groupInvites: "contacts", profilePhotos: "nobody" };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ users: [] }))
      .mockResolvedValueOnce(jsonResponse({ privacy }))
      .mockResolvedValueOnce(jsonResponse({ privacy: { ...privacy, directMessages: "nobody" } }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(api.searchUsers("@snow user")).resolves.toEqual({ users: [] });
    await expect(api.privacy.get()).resolves.toEqual({ privacy });
    await expect(api.privacy.update({ directMessages: "nobody" })).resolves.toEqual({
      privacy: { ...privacy, directMessages: "nobody" },
    });
    expect(fetchMock.mock.calls[0]?.[0]).toMatch(/\/users\/search\?q=snow\+user$/);
    expect(fetchMock.mock.calls[1]?.[0]).toMatch(/\/users\/me\/privacy$/);
    expect(fetchMock.mock.calls[2]?.[1]).toMatchObject({ method: "PATCH", body: '{"directMessages":"nobody"}' });
  });

  it("uses live account, unblock, and server-member management routes", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ success: true }))
      .mockResolvedValueOnce(jsonResponse({ success: true }))
      .mockResolvedValueOnce(jsonResponse({ members: [] }));
    vi.stubGlobal("fetch", fetchMock);

    await api.deleteAccount({ password: "secret", confirmation: "DELETE" });
    await api.unblockUser(id);
    await api.serverMembers(id);

    expect(fetchMock.mock.calls[0]?.[0]).toMatch(/\/users\/me$/);
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ method: "DELETE" });
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({ password: "secret", confirmation: "DELETE" });
    expect(fetchMock.mock.calls[1]?.[0]).toMatch(/\/friends\/.*\/block$/);
    expect(fetchMock.mock.calls[1]?.[1]).toMatchObject({ method: "DELETE" });
    expect(fetchMock.mock.calls[2]?.[0]).toMatch(/\/servers\/.*\/members$/);
  });

  it("joins only the expected call and declines it using the durable ID", async () => {
    const credentials = { callId: id, roomName: "call-room", url: "wss://voice.example", token: "token", canEnd: true };
    const fetchMock = vi.fn().mockResolvedValueOnce(jsonResponse(credentials)).mockResolvedValueOnce(jsonResponse({ accepted: true }))
      .mockResolvedValueOnce(jsonResponse(credentials));
    vi.stubGlobal("fetch", fetchMock);

    await expect(api.callToken(id, { video: true, expectedCallId: id })).resolves.toEqual(credentials);
    await expect(api.declineCall(id)).resolves.toEqual({ accepted: true });
    await api.callToken(id, { video: false });
    expect(fetchMock.mock.calls[0]?.[0]).toMatch(/\/calls\/token$/);
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ method: "POST" });
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({ streamId: id, expectedCallId: id });
    expect(fetchMock.mock.calls[1]?.[0]).toMatch(/\/calls\/.*\/decline$/);
    expect(fetchMock.mock.calls[1]?.[1]).toMatchObject({ method: "POST" });
    expect(JSON.parse(String(fetchMock.mock.calls[2]?.[1]?.body))).toEqual({ streamId: id });
  });

  it("publishes an uploaded profile photo and revokes only other sessions", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(jsonResponse({ profile: { user: { id }, photos: [] } }))
      .mockResolvedValueOnce(jsonResponse({ revoked: 2 }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(api.addProfilePhoto(id)).resolves.toMatchObject({ profile: { user: { id } } });
    await expect(api.settings.revokeOtherSessions()).resolves.toEqual({ revoked: 2 });
    expect(fetchMock.mock.calls[0]?.[0]).toMatch(/\/users\/me\/profile-photos$/);
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ method: "POST" });
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({ attachmentId: id });
    expect(fetchMock.mock.calls[1]?.[0]).toMatch(/\/auth\/sessions\/revoke-others$/);
    expect(fetchMock.mock.calls[1]?.[1]).toMatchObject({ method: "POST" });
  });

  it("notifies the server when leaving or ending a call", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);

    await api.leaveCall(id);
    await api.endCall(id);

    expect(fetchMock.mock.calls[0]?.[0]).toMatch(/\/calls\/.*\/leave$/);
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ method: "POST" });
    expect(fetchMock.mock.calls[1]?.[0]).toMatch(/\/calls\/.*\/end$/);
    expect(fetchMock.mock.calls[1]?.[1]).toMatchObject({ method: "POST" });
  });

  it("coalesces concurrent unauthorized requests behind one refresh", async () => {
    let protectedCalls = 0;
    let refreshCalls = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/auth/refresh")) {
        refreshCalls += 1;
        return jsonResponse({ success: true });
      }
      protectedCalls += 1;
      return protectedCalls <= 2 ? jsonResponse({ message: "expired" }, 401) : jsonResponse({ user: { id } });
    });
    vi.stubGlobal("fetch", fetchMock);

    await Promise.all([api.me(), api.me()]);

    expect(refreshCalls).toBe(1);
    expect(protectedCalls).toBe(4);
  });

  it("invalidates an in-flight refresh before logout can be followed by a stale retry", async () => {
    let releaseRefresh!: (response: Response) => void;
    const refresh = new Promise<Response>((resolve) => { releaseRefresh = resolve; });
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/auth/refresh")) return refresh;
      if (url.endsWith("/auth/logout")) return Promise.resolve(new Response(null, { status: 204 }));
      return Promise.resolve(jsonResponse({ message: "expired" }, 401));
    });
    vi.stubGlobal("fetch", fetchMock);

    const request = api.me();
    await vi.waitFor(() => expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith("/auth/refresh"))).toBe(true));
    await api.logout();
    releaseRefresh(jsonResponse({ success: true }));

    await expect(request).rejects.toMatchObject({ name: "AbortError" });
    expect(fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/auth/me"))).toHaveLength(1);
  });
});
