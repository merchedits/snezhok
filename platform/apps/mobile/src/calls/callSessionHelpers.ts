import { PermissionsAndroid, Platform } from "react-native";
import { type Room, Track } from "livekit-client";

import { recordDiagnostic } from "../diagnostics/diagnostics";
import type { CallNetworkStats } from "./callStats";
import { mayPublishSource } from "./callPublishPermissions";

export type CallKind = "direct" | "group" | "voice";

export const emptyCallStats: CallNetworkStats = {
  pingMs: null, jitterMs: null, packetLossPercent: null,
  inboundKbps: 0, outboundKbps: 0, codecs: [], iceCandidateType: null, transportProtocol: null, sampledAt: 0,
};

export async function requestAndroidPermission(permission: string): Promise<boolean> {
  if (Platform.OS !== "android") return true;
  if (await PermissionsAndroid.check(permission as never)) return true;
  return (await PermissionsAndroid.request(permission as never)) === PermissionsAndroid.RESULTS.GRANTED;
}

export function callKind(streamId: string, conversations: readonly { id: string; kind: "direct" | "group" }[], channels: readonly { id: string }[]): CallKind {
  const conversation = conversations.find((item) => item.id === streamId);
  if (conversation) return conversation.kind;
  return channels.some((item) => item.id === streamId) ? "voice" : "direct";
}

export async function retryCallLifecycle(operation: () => Promise<void>): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      await operation();
      return;
    } catch (error) {
      if (attempt === 2) {
        recordDiagnostic("warn", "call", "Call lifecycle acknowledgement failed", { errorName: error instanceof Error ? error.name.slice(0, 80) : "UnknownError" });
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, attempt === 0 ? 250 : 1_000));
    }
  }
}

export function withCallSetupTimeout<T>(operation: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("CALL_CONNECTION_TIMEOUT")), timeoutMs);
    void operation.then(
      (value) => { clearTimeout(timeout); resolve(value); },
      (error) => { clearTimeout(timeout); reject(error); },
    );
  });
}

export function canPublishSource(room: Room, source: Track.Source): boolean {
  if (source === Track.Source.Unknown) return false;
  return mayPublishSource(room.localParticipant.permissions, source);
}
