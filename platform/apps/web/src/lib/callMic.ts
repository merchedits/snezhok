import type { Participant, Room } from "livekit-client";
import type { AppSettings, Id } from "@snezhok/contracts";
import { createEnhancedMicChain, type EnhancedMicChain } from "./audioProcessor.js";
import { preferredDevice } from "./callDevices.js";
import type { ScreenShareQuality } from "./callQuality.js";

export type CallStatus = "idle" | "connecting" | "connected" | "reconnecting" | "failed";
export interface JoinOptions { video?: boolean; expectedCallId?: Id }
export interface BeforeLogoutDetail { waitUntil(promise: Promise<unknown>): void }
export interface WakeLockHandle { release(): Promise<void> }

export interface CallContextValue {
  room: Room | null;
  roomId: Id | null;
  canEnd: boolean;
  title: string;
  status: CallStatus;
  connectedAt: number | null;
  error: string | null;
  participants: Participant[];
  activeSpeakerIds: Set<string>;
  muted: boolean;
  deafened: boolean;
  cameraEnabled: boolean;
  screenSharing: boolean;
  surfaceOpen: boolean;
  participantVolumes: Record<string, number>;
  localMutedIds: Set<string>;
  join: (roomId: Id, title: string, options?: JoinOptions) => Promise<void>;
  retry: () => Promise<void>;
  leave: (options?: { endForEveryone?: boolean }) => Promise<void>;
  toggleMute: () => Promise<void>;
  toggleDeafen: () => Promise<void>;
  toggleCamera: () => Promise<void>;
  toggleScreenShare: (options?: ScreenShareQuality) => Promise<void>;
  setParticipantVolume: (identity: string, volume: number) => void;
  toggleLocalMute: (identity: string) => void;
  setSurfaceOpen: (open: boolean) => void;
}

export async function applyMicrophoneProfile(
  activeRoom: Room,
  enable: boolean,
  voice: AppSettings | undefined,
  previousChain: EnhancedMicChain | null,
): Promise<EnhancedMicChain | null> {
  previousChain?.dispose();
  if (!enable) {
    await activeRoom.localParticipant.setMicrophoneEnabled(false);
    return null;
  }
  const mic = preferredDevice("audioinput");
  const constraints: MediaTrackConstraints = {
    ...(mic !== "default" ? { deviceId: { ideal: mic } } : {}),
    echoCancellation: voice?.echoCancellation ?? true,
    noiseSuppression: voice?.noiseSuppression !== "off",
    autoGainControl: voice?.autoGainControl ?? true,
  };
  if (voice?.noiseSuppression === "high" && navigator.mediaDevices?.getUserMedia) {
    try {
      const raw = await navigator.mediaDevices.getUserMedia({ audio: constraints });
      const rawTrack = raw.getAudioTracks()[0];
      const chain = rawTrack ? createEnhancedMicChain(rawTrack) : null;
      if (chain) {
        const { Track } = await import("livekit-client");
        await activeRoom.localParticipant.setMicrophoneEnabled(false);
        await activeRoom.localParticipant.publishTrack(chain.outputTrack, { source: Track.Source.Microphone, dtx: true, red: true });
        return chain;
      }
      raw.getTracks().forEach((t) => t.stop());
    } catch { /* Fall back cleanly to standard WebRTC mic capture. */ }
  }
  await activeRoom.localParticipant.setMicrophoneEnabled(true, constraints);
  return null;
}
