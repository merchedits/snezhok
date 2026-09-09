import { describe, expect, it } from "vitest";
import type { Message } from "@snezhok/contracts";
import { mergeMessage, mergeMessages } from "./appContextDomain.js";

describe("message reconciliation", () => {
  it("replaces an optimistic row when a page acknowledges its client id", () => {
    const optimistic = { id: "client-1", clientId: "client-1", sequence: 99, pending: true, text: "pending" } as Message;
    const saved = { ...optimistic, id: "server-1", sequence: 10, pending: false, text: "saved" } as Message;
    expect(mergeMessage([optimistic], saved)).toEqual([saved]);
  });
});


describe("batch message reconciliation", () => {
  const row = (id: string, sequence: number, patch: Partial<Message> = {}) => ({ id, sequence, text: id, ...patch }) as Message;
  it("merges overlapping pages and repeated acknowledgements in stream order", () => {
    const pending = row("send", 100, { clientId: "send", pending: true });
    const saved = row("server", 3, { clientId: "send" });
    expect(mergeMessages([row("two", 2), pending, row("one", 1), row("two", 2), saved, saved]))
      .toEqual([row("one", 1), row("two", 2), saved]);
  });
  it("keeps the acknowledgement when an offline pending row is replayed later", () => {
    const saved = row("server", 3, { clientId: "send" });
    expect(mergeMessages([saved, row("send", 100, { pending: true })])).toEqual([saved]);
  });
  it("replaces a failed row whose id is the acknowledgement client id", () => {
    const saved = row("server", 3, { clientId: "send" });
    expect(mergeMessages([row("send", 100, { failed: true }), saved])).toEqual([saved]);
  });
  it("applies updates without mutating the input or retaining duplicate ids", () => {
    const original = row("one", 1);
    const updated = { ...original, text: "edited" };
    const input = Object.freeze([original, row("two", 2), updated]);
    expect(mergeMessages(input)).toEqual([updated, row("two", 2)]);
    expect(original.text).toBe("one");
  });
});
