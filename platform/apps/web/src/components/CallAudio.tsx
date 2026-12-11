import { useEffect, useRef } from "react";
import type { Participant, TrackPublication } from "livekit-client";
import { attachBoostableAudio, type ParticipantVolumeNode } from "../lib/audioProcessor.js";

/** Renders remote participant audio tracks with Discord-style 0-200% GainNode
 *  per-participant volume boost, local per-user mute, and global Deafen. */
export function CallAudio({
  participants,
  localIdentity,
  deafened,
  volumes,
  localMutedIds,
}: {
  participants: Participant[];
  localIdentity: string | undefined;
  deafened: boolean;
  volumes: Record<string, number>;
  localMutedIds: Set<string>;
}) {
  return (
    <>
      {participants
        .filter((participant) => participant.identity !== localIdentity)
        .flatMap((participant) =>
          Array.from(participant.audioTrackPublications.values()).map(({ trackSid, track, source }) => {
            if (!track) return null;
            const key = source === "screen_share_audio" ? `${participant.identity}:screen` : participant.identity;
            const gain = volumes[key] ?? volumes[participant.identity] ?? 1;
            const isMuted = deafened || localMutedIds.has(participant.identity) || localMutedIds.has(key);
            return <RemoteAudio key={trackSid} track={track} gain={gain} muted={isMuted} />;
          }),
        )}
    </>
  );
}

function RemoteAudio({
  track,
  gain,
  muted,
}: {
  track: NonNullable<TrackPublication["track"]>;
  gain: number;
  muted: boolean;
}) {
  const ref = useRef<HTMLAudioElement>(null);
  const mixerRef = useRef<ParticipantVolumeNode | null>(null);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const mediaTrack = track.mediaStreamTrack;
    if (mediaTrack && gain > 1) {
      mixerRef.current = attachBoostableAudio(mediaTrack, element, muted ? 0 : gain);
      void element.play().catch(() => undefined);
      return () => {
        mixerRef.current?.dispose();
        mixerRef.current = null;
        element.srcObject = null;
      };
    }
    track.attach(element);
    element.muted = muted;
    element.volume = Math.min(1, Math.max(0, gain));
    return () => { track.detach(element); };
  }, [track, gain > 1]);

  useEffect(() => {
    if (mixerRef.current) {
      mixerRef.current.setGain(gain, muted);
    } else if (ref.current) {
      ref.current.muted = muted;
      ref.current.volume = Math.min(1, Math.max(0, gain));
    }
  }, [gain, muted]);

  return <audio ref={ref} autoPlay />;
}
