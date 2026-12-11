import type { BootstrapPayload, CallUpdatePayload, Id } from "@snezhok/contracts";
import { api } from "../lib/api.js";

export const INVITE_LIFETIME = 90_000;
export type CallInvite = CallUpdatePayload & { streamId: Id; callerId: Id; startedAt: number };

export function incomingCall(current: CallInvite | null, event: CallUpdatePayload, data: BootstrapPayload, busy: boolean, now = Date.now()): CallInvite | null {
  if (event.state === "ended" || event.answeredByIds?.includes(data.me.id)) {
    return current?.roomId === event.roomId ? null : current;
  }
  if (busy || !event.streamId || event.streamKind === "channel" || !event.callerId || event.callerId === data.me.id ||
    !Number.isFinite(event.startedAt) || Math.abs(now - event.startedAt!) >= INVITE_LIFETIME ||
    data.conversations.find((item) => item.id === event.streamId)?.muted) return current;
  if (current && (current.roomId === event.roomId || current.startedAt > event.startedAt!)) return current;
  return { ...event, streamId: event.streamId, callerId: event.callerId, startedAt: event.startedAt! };
}

export function answerInvite(invite: CallInvite, title: string, video: boolean, join: (streamId: Id, title: string, options: { video: boolean; expectedCallId: Id }) => Promise<void>) {
  return join(invite.streamId, title, { video, expectedCallId: invite.roomId });
}

export function declineInvite(invite: CallInvite) {
  return api.declineCall(invite.roomId);
}
