import { afterEach, expect, it, vi } from "vitest";
import type { BootstrapPayload, Message } from "@snezhok/contracts";
import { isQuietHours, notifyMessage, unreadTitle } from "./notifications.js";

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it("mirrors the server's configured local weekday and overnight quiet hours", () => {
  const schedule = { quietHoursStart: 1320, quietHoursEnd: 480, quietHoursDays: [1], quietHoursTimezoneOffsetMinutes: -120 };
  expect(isQuietHours(schedule, new Date("2026-01-04T23:30:00Z"))).toBe(true);
  expect(isQuietHours(schedule, new Date("2026-01-05T20:00:00Z"))).toBe(true);
  expect(isQuietHours(schedule, new Date("2026-01-05T06:00:00Z"))).toBe(false);
  expect(isQuietHours(schedule, new Date("2026-01-05T23:30:00Z"))).toBe(false);
  expect(isQuietHours({ ...schedule, quietHoursStart: null })).toBe(false);
});

it("formats the unread badge and removes it after the last chat is read", () => {
  expect(unreadTitle(3)).toBe("(3) Снежок");
  expect(unreadTitle(0)).toBe("Снежок");
});

it("creates a private desktop notification when hidden and opens the conversation on click", () => {
  vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  const focus = vi.spyOn(window, "focus").mockImplementation(() => undefined);
  const select = vi.fn();
  const records: DesktopNotification[] = [];
  class DesktopNotification {
    static permission = "granted";
    onclick?: () => void;
    close = vi.fn();
    constructor(readonly title: string, readonly options: NotificationOptions) { records.push(this); }
  }
  vi.stubGlobal("Notification", DesktopNotification);
  const data = {
    me: { id: "me" }, conversations: [{ id: "chat" }],
    settings: { language: "ru", notificationPreviews: false, notificationSound: false },
  } as BootstrapPayload;
  const message = {
    id: "message", streamId: "chat", streamKind: "conversation", sender: { id: "peer", displayName: "Peer" }, text: "private text", kind: "text", createdAt: Date.now(),
  } as Message;
  notifyMessage(message, { ...data, settings: { ...data.settings, messageNotifications: false } }, select);
  notifyMessage({ ...message, silent: true }, data, select);
  notifyMessage(message, data, select);
  expect(records).toHaveLength(1);
  expect(records[0]).toMatchObject({ title: "Снежок", options: { body: "Новое сообщение", silent: true } });
  records[0]!.onclick?.();
  expect(focus).toHaveBeenCalledOnce();
  expect(select).toHaveBeenCalledWith({ id: "chat", kind: "conversation" });
});
