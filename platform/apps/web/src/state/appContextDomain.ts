import type { BootstrapPayload, Id, Message, MessagePreview } from "@snezhok/contracts";

import { productCapabilities } from "../config/productCapabilities.js";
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
  return payload && localStorage.getItem(OWNER_CACHE) === payload.me.id ? payload : null;
}

export function cacheBootstrap(payload: BootstrapPayload): void {
  writeCache(BOOTSTRAP_CACHE, payload);
  localStorage.setItem(OWNER_CACHE, payload.me.id);
}

export function cacheSelection(selection: StreamSelection): void { writeCache(SELECTION_CACHE, selection); }
export function cachedOwnerId(): string | null { return localStorage.getItem(OWNER_CACHE) ?? parseCache<BootstrapPayload>(BOOTSTRAP_CACHE)?.me.id ?? null; }
export function setCachedOwner(ownerId: string): void { localStorage.setItem(OWNER_CACHE, ownerId); }
export function clearCachedSession(options: { preserveOwner?: boolean } = {}): void {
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
      if ((winner.pending || winner.failed) && !previous.pending && !previous.failed) winner = previous;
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
  if (error instanceof RequestError) return error.message;
  if (error instanceof Error) return error.message;
  return "Request failed. Retry.";
}

export function isPermanentOutboxFailure(error: unknown): boolean {
  return error instanceof RequestError && error.status >= 400 && error.status < 500 && ![408, 409, 425, 429].includes(error.status);
}

export function outboxDelay(attempts: number): number { return Math.min(60_000, 1_000 * (2 ** Math.min(6, Math.max(0, attempts - 1)))); }
