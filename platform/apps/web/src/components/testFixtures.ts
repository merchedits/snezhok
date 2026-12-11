import { vi } from "vitest";
import type { Attachment, BootstrapPayload, Message } from "@snezhok/contracts";

export function createTestMockState() {
  return {
    listeners: new Map<string, (...args: any[]) => void>(),
    rows: [] as Message[],
    bootstrap: {} as BootstrapPayload,
    me: vi.fn(),
    sendMessage: vi.fn(),
    updateConversationPreferences: vi.fn(),
    deleteMessage: vi.fn(),
    react: vi.fn(),
    messageContext: vi.fn(),
    pinned: vi.fn(),
    upload: vi.fn(),
    searchUsers: vi.fn(),
    search: vi.fn(),
    createConversation: vi.fn(),
    sendFriendRequest: vi.fn(),
    updateSettings: vi.fn(),
    getPrivacy: vi.fn(),
    updatePrivacy: vi.fn(),
    outbox: new Map<string, any>(),
  };
}

export type TestMockState = ReturnType<typeof createTestMockState>;

export function resetTestMockState(mockState: TestMockState) {
  mockState.listeners.clear();
  mockState.outbox.clear();
  mockState.rows = [];
  mockState.me.mockReset();
  mockState.sendMessage.mockReset();
  mockState.updateConversationPreferences.mockReset();
  mockState.deleteMessage.mockReset();
  mockState.react.mockReset();
  mockState.messageContext.mockReset();
  mockState.pinned.mockReset().mockResolvedValue({ messages: [] });
  mockState.upload.mockReset();
  mockState.searchUsers.mockReset().mockResolvedValue({ users: [] });
  mockState.search.mockReset().mockResolvedValue({ people: [], messages: [], files: [] });
  mockState.createConversation.mockReset();
  mockState.sendFriendRequest.mockReset();
  mockState.updateSettings.mockReset();
  mockState.getPrivacy.mockReset();
  mockState.updatePrivacy.mockReset();
}

export function makeBootstrap(language: "ru" | "en" = "ru"): BootstrapPayload {
  const me = { id: "me", displayName: "Вика", username: "vika", avatarUrl: null, avatarColor: "#5b8def", bio: "", statusText: "", presence: "online" as const, lastSeenAt: 0, isAdmin: false };
  const lina = { id: "lina", displayName: "Лина", username: "lina", avatarUrl: null, avatarColor: "#ed6a5a", bio: "", statusText: "", presence: "online" as const, lastSeenAt: 0 };
  return {
    me,
    conversations: [
      { id: "chat-1", kind: "direct", title: "Лина", avatarUrl: null, participants: [me, lina], unreadCount: 2, mentionCount: 0, pinned: false, muted: false, archived: false, saved: false, updatedAt: 2000, lastMessage: { id: "m0", senderId: "lina", senderName: "Лина", text: "Привет!", kind: "text", createdAt: Date.now() } },
      { id: "chat-2", kind: "direct", title: "Миша", avatarUrl: null, participants: [me], unreadCount: 0, mentionCount: 0, pinned: false, muted: false, archived: false, saved: false, updatedAt: 1000, lastMessage: null },
    ],
    friends: [],
    channels: [],
    servers: [],
    categories: [],
    settings: {
      theme: "light", accent: "blue", fontScale: 1, density: "comfortable", bubbleRadius: 16,
      reducedMotion: false, highContrast: false, language, readReceipts: true, showLastSeen: true,
      stripMediaLocation: true, defaultUploadQuality: "auto", autoDownloadWifi: true, autoDownloadMobile: false,
      noiseSuppression: "standard", echoCancellation: true, autoGainControl: true, microphoneMode: "phone",
      callAudioRoute: "auto", callQuality: "auto", screenShareQuality: "auto", pushToTalk: false,
      cooperativeMatureContent: false, messageNotifications: true, callNotifications: true,
      notificationPreviews: true, notificationSound: true, notificationMobile: true,
      notificationMentionsOnly: false, quietHoursStart: null, quietHoursEnd: null,
      quietHoursTimezoneOffsetMinutes: 0, quietHoursDays: [0, 1, 2, 3, 4, 5, 6],
    },
    eventCursor: 1,
  };
}

export const stickerAttachment = {
  id: "attachment", ownerId: "lina", kind: "image", filename: "snezhok-sticker-love.png",
  mimeType: "image/png", bytes: 1024, width: 256, height: 256, durationMs: null, quality: "original",
  url: "/files/sticker.png", thumbnailUrl: null, checksum: "checksum",
} satisfies Attachment;

export function makeMessage(bootstrap: BootstrapPayload, text: string, sequence: number, patch: Partial<Message> = {}): Message {
  return {
    id: `message-${sequence}`, clientId: null, streamKind: "conversation", streamId: "chat-1", sequence,
    kind: "text", text, sender: bootstrap.conversations[0]!.participants[1]!,
    attachments: [], reactions: [], replyTo: null, createdAt: new Date(2026, 9, 1, 12, 0, sequence).getTime(),
    deletedAt: null, editedAt: null, pinnedAt: null, ...patch,
  };
}

export function prepareTestShell(mockState: TestMockState) {
  mockState.bootstrap = makeBootstrap("en");
  mockState.searchUsers.mockResolvedValue({ users: [] });
  mockState.search.mockResolvedValue({ people: [], messages: [], files: [] });
  mockState.me.mockResolvedValue({ user: mockState.bootstrap.me });
  mockState.pinned.mockResolvedValue({ messages: [] });
  vi.spyOn(Element.prototype, "clientHeight", "get").mockImplementation(function (this: Element) {
    return this.classList.contains("message-list") ? 640 : 0;
  });
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(80);
}
