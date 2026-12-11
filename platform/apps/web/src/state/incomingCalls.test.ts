import { expect, it, vi } from "vitest";
import type { BootstrapPayload, CallUpdatePayload } from "@snezhok/contracts";
import { api } from "../lib/api.js";
import { answerInvite, declineInvite, incomingCall, INVITE_LIFETIME } from "./incomingCalls.js";

const data = { me: { id: "me" }, conversations: [{ id: "chat", muted: false }] } as BootstrapPayload;
const now = 100_000;
const event: CallUpdatePayload = {
  roomId: "call-id", participantIds: ["other"], callerId: "other", state: "started",
  streamId: "chat", streamKind: "conversation", startedAt: now - 100,
};

it("ignores stale, self, muted, voice-channel, and busy invites", () => {
  expect(incomingCall(null, { ...event, startedAt: now - INVITE_LIFETIME }, data, false, now)).toBeNull();
  expect(incomingCall(null, { ...event, callerId: "me" }, data, false, now)).toBeNull();
  expect(incomingCall(null, { ...data.conversations[0], ...event }, { ...data, conversations: [{ ...data.conversations[0]!, muted: true }] }, false, now)).toBeNull();
  expect(incomingCall(null, { ...event, streamKind: "channel" }, data, false, now)).toBeNull();
  expect(incomingCall(null, event, data, true, now)).toBeNull();
});

it("dismisses the matched invite when the call ends or another device answers", () => {
  const invite = incomingCall(null, event, data, false, now)!;
  expect(invite.roomId).toBe("call-id");
  expect(incomingCall(invite, { ...event, roomId: "unrelated", state: "ended" }, data, false, now)).toBe(invite);
  expect(incomingCall(invite, { ...event, state: "ended" }, data, false, now)).toBeNull();
  expect(incomingCall(invite, { ...event, answeredByIds: ["me"] }, data, false, now)).toBeNull();
});

it("answers the invited call ID and declines the same server session", async () => {
  const invite = incomingCall(null, event, data, false, now)!;
  const join = vi.fn(async () => undefined);
  const decline = vi.spyOn(api, "declineCall").mockResolvedValue({ accepted: true });
  try {
    await answerInvite(invite, "Friend", false, join);
    await answerInvite(invite, "Friend", true, join);
    expect(join.mock.calls).toEqual([
      ["chat", "Friend", { video: false, expectedCallId: "call-id" }],
      ["chat", "Friend", { video: true, expectedCallId: "call-id" }],
    ]);
    await declineInvite(invite);
    expect(decline).toHaveBeenCalledWith("call-id");
  } finally { decline.mockRestore(); }
});
