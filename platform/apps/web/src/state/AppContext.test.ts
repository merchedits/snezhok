import { describe, expect, it } from "vitest";
import type { Message } from "@snezhok/contracts";
import { applyContextJumpRanges, applyHistoryPageRanges, contiguousMessagesForCache, mergeMessage, mergeMessages, resolveHistoryGaps } from "./appContextDomain.js";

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

describe("history gap range tracking", () => {
  const seq = (n: number) => ({ id: `m-${n}`, sequence: n, text: `msg ${n}` }) as Message;

  it("keeps the gap boundary when an older page only partially bridges missing messages", () => {
    const latest = [seq(101), seq(150)];
    const initial = applyHistoryPageRanges([], latest, undefined, latest, undefined, "101");
    expect(initial.gaps).toEqual([]);

    const jumpChunk = [seq(1), seq(40)];
    const afterJumpRows = mergeMessages([...jumpChunk, ...latest]);
    const afterJump = applyContextJumpRanges(latest, afterJumpRows, initial.ranges, jumpChunk);
    expect(afterJump.gaps).toEqual(["m-101"]);

    // Fetching [51..100] bridges 101, but 41..50 are still missing so gap shifts to m-51.
    const olderPage = [seq(51), seq(100)];
    const afterPartialRows = mergeMessages([...afterJumpRows, ...olderPage]);
    const afterPartial = applyHistoryPageRanges(afterJumpRows, afterPartialRows, afterJump.ranges, olderPage, "101", "51");
    expect(afterPartial.gaps).toEqual(["m-51"]);

    // Fetching [41..50] bridges the remaining gap completely.
    const bridgePage = [seq(41), seq(50)];
    const bridgedRows = mergeMessages([...afterPartialRows, ...bridgePage]);
    const bridged = applyHistoryPageRanges(afterPartialRows, bridgedRows, afterPartial.ranges, bridgePage, "51", "41");
    expect(bridged.gaps).toEqual([]);
  });

  it("tracks multiple separate gaps across distant jumps", () => {
    const latest = [seq(120), seq(150)];
    const r1 = applyHistoryPageRanges([], latest, undefined, latest, undefined, "120");
    const c1 = [seq(60), seq(80)];
    const rows1 = mergeMessages([...c1, ...latest]);
    const r2 = applyContextJumpRanges(latest, rows1, r1.ranges, c1);
    const c2 = [seq(1), seq(20)];
    const rows2 = mergeMessages([...c2, ...rows1]);
    const r3 = applyContextJumpRanges(rows1, rows2, r2.ranges, c2);
    expect(r3.gaps).toEqual(["m-60", "m-120"]);
  });

  it("shifts the gap marker if the boundary message is hidden and caches only the contiguous latest tail", () => {
    const latest = [seq(101), seq(102), seq(150)];
    const initial = applyHistoryPageRanges([], latest, undefined, latest, undefined, "101");
    const jumped = [seq(1), seq(40)];
    const merged = mergeMessages([...jumped, ...latest]);
    const afterJump = applyContextJumpRanges(latest, merged, initial.ranges, jumped);
    expect(afterJump.gaps).toEqual(["m-101"]);

    // Deleting m-101 for self keeps the gap warning on m-102.
    const withoutBoundary = merged.filter((item) => item.id !== "m-101");
    expect(resolveHistoryGaps(withoutBoundary, afterJump.ranges)).toEqual(["m-102"]);

    // Offline cache keeps only the contiguous latest tail while gaps exist.
    expect(contiguousMessagesForCache(merged, afterJump.ranges).map((item) => item.id)).toEqual(["m-101", "m-102", "m-150"]);
  });
});
