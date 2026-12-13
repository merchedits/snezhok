import type { BootstrapPayload, Id, Message, MessagePreview } from "@snezhok/contracts";

import { desktop } from "../lib/desktopBridge.js";
import { productCapabilities } from "../config/productCapabilities.js";
import { errorCopy } from "../lib/i18n.js";
import { RequestError } from "../lib/api.js";

export interface StreamSelection { kind: "conversation" | "channel"; id: Id }

const BOOTSTRAP_CACHE = "snezhok.v3.bootstrap";
const SELECTION_CACHE = "snezhok.v3.selection";
const OWNER_CACHE = "snezhok.v3.owner";

export function selectionKey(selection: StreamSelection) { return `${selection.kind}:${selection.id}`; }

export function parseCache<T>(key: string): T | null {
  try { const value = localStorage.getItem(key); return value ? JSON.parse(value) as T : null; }
  catch { return null; }
}

export function writeCache(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)); }
  catch { /* A full or disabled cache must not break messaging. */ }
}

export function cachedBootstrap(): BootstrapPayload | null {
  const payload = parseCache<BootstrapPayload>(BOOTSTRAP_CACHE);
  if (!payload || typeof payload.me?.id !== "string" || payload.me.id !== parseOwner() ||
    !Array.isArray(payload.conversations) || !Array.isArray(payload.channels) || !Array.isArray(payload.servers) ||
    !Array.isArray(payload.categories) || !Array.isArray(payload.friends) || !payload.settings ||
    !Number.isSafeInteger(payload.eventCursor)) return null;
  // Older snapshots deliberately keep the last verified server checkpoint.
  return payload;
}

let pendingBootstrapPayload: BootstrapPayload | null = null;
let bootstrapFlushTimer: number | null = null;
let lastBootstrapWriteAt = 0;
let lastBootstrapOwnerId: string | null = null;

export function cacheBootstrap(payload: BootstrapPayload): void {
  setCachedOwner(payload.me.id);
  if (desktop.isDesktop()) {
    void desktop.saveKv(payload.me.id, "bootstrap", payload);
  }
  const now = Date.now();
  let cacheMissing = false;
  try { cacheMissing = !localStorage.getItem(BOOTSTRAP_CACHE); } catch { cacheMissing = false; }
  if (typeof window === "undefined" || cacheMissing || lastBootstrapOwnerId !== payload.me.id || now - lastBootstrapWriteAt >= 400) {
    lastBootstrapWriteAt = now;
    lastBootstrapOwnerId = payload.me.id;
    pendingBootstrapPayload = null;
    if (bootstrapFlushTimer !== null && typeof window !== "undefined") {
      window.clearTimeout(bootstrapFlushTimer);
      bootstrapFlushTimer = null;
    }
    writeCache(BOOTSTRAP_CACHE, payload);
    return;
  }
  pendingBootstrapPayload = payload;
  if (bootstrapFlushTimer !== null) return;
  bootstrapFlushTimer = window.setTimeout(() => {
    bootstrapFlushTimer = null;
    if (pendingBootstrapPayload) {
      lastBootstrapWriteAt = Date.now();
      lastBootstrapOwnerId = pendingBootstrapPayload.me.id;
      writeCache(BOOTSTRAP_CACHE, pendingBootstrapPayload);
      pendingBootstrapPayload = null;
    }
  }, 400);
}

export function cacheSelection(selection: StreamSelection): void { writeCache(SELECTION_CACHE, selection); }
function parseOwner(): string | null {
  try { return localStorage.getItem(OWNER_CACHE); } catch { return null; }
}
export function cachedOwnerId(): string | null { return parseOwner() ?? parseCache<BootstrapPayload>(BOOTSTRAP_CACHE)?.me?.id ?? null; }
export function setCachedOwner(ownerId: string): void {
  try { localStorage.setItem(OWNER_CACHE, ownerId); } catch { /* Browser cache unavailable. */ }
}
export function clearCachedSession(options: { preserveOwner?: boolean } = {}): void {
  pendingBootstrapPayload = null;
  lastBootstrapWriteAt = 0;
  lastBootstrapOwnerId = null;
  if (bootstrapFlushTimer !== null && typeof window !== "undefined") {
    window.clearTimeout(bootstrapFlushTimer);
    bootstrapFlushTimer = null;
  }
  localStorage.removeItem(BOOTSTRAP_CACHE);
  localStorage.removeItem(SELECTION_CACHE);
  if (!options.preserveOwner) localStorage.removeItem(OWNER_CACHE);
}

export function initialSelection(payload: BootstrapPayload): StreamSelection | null {
  const cached = parseCache<StreamSelection>(SELECTION_CACHE);
  if (cached?.kind === "conversation" && payload.conversations.some((item) => item.id === cached.id)) return cached;
  if (productCapabilities.servers && cached?.kind === "channel" && payload.channels.some((item) => item.id === cached.id)) return cached;
  const conversation = payload.conversations.find((item) => !item.archived) || payload.conversations[0];
  if (conversation) return { kind: "conversation", id: conversation.id };
  const channel = productCapabilities.servers ? payload.channels.find((item) => item.kind === "text") : undefined;
  return channel ? { kind: "channel", id: channel.id } : null;
}

/** Reconcile a page/cache batch once, then order it by the durable stream sequence. */
export function mergeMessages(messages: readonly Message[]): Message[] {
  const rows: Array<Message | null> = [];
  const byId = new Map<string, number>();
  const byClientId = new Map<string, number>();
  const clientKey = (message: Message) => message.clientId || ((message.pending || message.failed) ? message.id : null);
  for (const incoming of messages) {
    const key = clientKey(incoming);
    const matches = new Set<number>();
    const sameId = byId.get(incoming.id);
    const sameClient = key ? byClientId.get(key) : undefined;
    if (sameId !== undefined) matches.add(sameId);
    if (sameClient !== undefined) matches.add(sameClient);
    // A replayed pending send must never replace its server acknowledgement.
    let winner = incoming;
    for (const index of matches) {
      const previous = rows[index]!;
      if (((winner.pending || winner.failed) && !previous.pending && !previous.failed) ||
        (winner.id === previous.id && ((previous.revision ?? 0) > (winner.revision ?? 0) ||
          (previous.deletedAt && !winner.deletedAt)))) winner = previous;
      byId.delete(previous.id);
      const previousKey = clientKey(previous);
      if (previousKey) byClientId.delete(previousKey);
      rows[index] = null;
    }
    const index = matches.size ? Math.min(...matches) : rows.length;
    rows[index] = winner;
    byId.set(winner.id, index);
    const winnerKey = clientKey(winner);
    if (winnerKey) byClientId.set(winnerKey, index);
  }
  return rows.filter((message): message is Message => message !== null)
    .sort((a, b) => a.sequence - b.sequence);
}

export function mergeMessage(list: Message[], incoming: Message): Message[] {
  return mergeMessages([...list, incoming]);
}

export function toPreview(message: Message): MessagePreview {
  return { id: message.id, senderId: message.sender.id, senderName: message.sender.displayName, text: message.text, kind: message.kind, createdAt: message.createdAt };
}

export function userMessage(error: unknown): string {
  return errorCopy(error, "Request failed. Retry.");
}

export function isPermanentOutboxFailure(error: unknown): boolean {
  return error instanceof RequestError && error.status >= 400 && error.status < 500 && ![408, 409, 425, 429].includes(error.status);
}

export function outboxDelay(attempts: number): number { return Math.min(60_000, 1_000 * (2 ** Math.min(6, Math.max(0, attempts - 1)))); }

export interface SequenceRange { min: number; max: number }

export function mergeSequenceRanges(ranges: readonly SequenceRange[]): SequenceRange[] {
  if (ranges.length <= 1) return ranges.map((range) => ({ ...range }));
  const sorted = [...ranges].sort((a, b) => a.min - b.min);
  const merged: SequenceRange[] = [{ ...sorted[0]! }];
  for (let index = 1; index < sorted.length; index += 1) {
    const next = sorted[index]!;
    const last = merged[merged.length - 1]!;
    if (next.min <= last.max + 1) last.max = Math.max(last.max, next.max);
    else merged.push({ ...next });
  }
  return merged;
}

export function seedRangesFromMessages(existing: readonly Message[], current?: readonly SequenceRange[]): SequenceRange[] {
  if (current?.length) return current.map((range) => ({ ...range }));
  const firstCommitted = existing.find((item) => !item.pending && !item.failed);
  return firstCommitted ? [{ min: firstCommitted.sequence, max: Number.POSITIVE_INFINITY }] : [];
}

/** Return the first committed message ID after every unbridged history gap. */
export function resolveHistoryGaps(messages: readonly Message[], ranges: readonly SequenceRange[]): Id[] {
  if (ranges.length <= 1) return [];
  const gaps: Id[] = [];
  for (let index = 1; index < ranges.length; index += 1) {
    const prevMax = ranges[index - 1]!.max;
    const nextMin = ranges[index]!.min;
    const hasBefore = messages.some((item) => !item.pending && !item.failed && item.sequence <= prevMax);
    const boundary = hasBefore ? messages.find((item) => !item.pending && !item.failed && item.sequence >= nextMin) : undefined;
    if (boundary && !gaps.includes(boundary.id)) gaps.push(boundary.id);
  }
  return gaps;
}

export function applyHistoryPageRanges(
  existing: readonly Message[],
  merged: readonly Message[],
  currentRanges: readonly SequenceRange[] | undefined,
  pageItems: readonly Message[],
  cursor?: string,
  nextCursor?: string | null,
): { ranges: SequenceRange[]; gaps: Id[] } {
  const firstPageSeq = pageItems.reduce((min, item) => Math.min(min, item.sequence), Number.POSITIVE_INFINITY);
  if (!cursor) {
    const ranges = [{ min: Number.isFinite(firstPageSeq) ? firstPageSeq : 0, max: Number.POSITIVE_INFINITY }];
    return { ranges, gaps: [] };
  }
  const cursorSeq = Number(cursor);
  const ranges = mergeSequenceRanges([
    ...seedRangesFromMessages(existing, currentRanges),
    ...(Number.isFinite(cursorSeq) ? [{ min: nextCursor && Number.isFinite(firstPageSeq) ? firstPageSeq : 0, max: cursorSeq }] : []),
  ]);
  return { ranges, gaps: resolveHistoryGaps(merged, ranges) };
}

export function applyContextJumpRanges(
  existing: readonly Message[],
  merged: readonly Message[],
  currentRanges: readonly SequenceRange[] | undefined,
  contextItems: readonly Message[],
): { ranges: SequenceRange[]; gaps: Id[] } {
  const base = seedRangesFromMessages(existing, currentRanges);
  const minSeq = contextItems.reduce((min, item) => Math.min(min, item.sequence), Number.POSITIVE_INFINITY);
  const maxSeq = contextItems.reduce((max, item) => Math.max(max, item.sequence), -1);
  const ranges = Number.isFinite(minSeq) && maxSeq >= 0 ? mergeSequenceRanges([...base, { min: minSeq, max: maxSeq }]) : base;
  return { ranges, gaps: resolveHistoryGaps(merged, ranges) };
}

/** Persist only the contiguous latest tail when non-contiguous jump chunks are loaded. */
export function contiguousMessagesForCache(messages: readonly Message[], ranges?: readonly SequenceRange[]): Message[] {
  if (!ranges || ranges.length <= 1) return [...messages];
  const tailMin = ranges[ranges.length - 1]!.min;
  return messages.filter((item) => item.pending || item.failed || item.sequence >= tailMin);
}
