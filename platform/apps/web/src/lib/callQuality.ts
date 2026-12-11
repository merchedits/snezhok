import type { Room, TrackPublishOptions, VideoCodec } from "livekit-client";

export interface ScreenShareQuality {
  width: number;
  height: number;
  frameRate: number;
  contentHint: "motion" | "text";
  audio?: boolean;
}

export interface CallTelemetry {
  rttMs: number | null;
  jitterMs: number | null;
  packetLossPct: number | null;
  videoCodec: string | null;
  audioCodec: string | null;
  videoResolution: string | null;
  videoFps: number | null;
  quality: "excellent" | "good" | "poor" | "unknown";
}

export const EMPTY_CALL_TELEMETRY: CallTelemetry = {
  rttMs: null,
  jitterMs: null,
  packetLossPct: null,
  videoCodec: null,
  audioCodec: null,
  videoResolution: null,
  videoFps: null,
  quality: "unknown",
};

/** Computes real LiveKit TrackPublishOptions for screen sharing so 30fps and
 *  60fps selections at 720p/1080p/1440p are honored instead of silently clamped
 *  to LiveKit's default 15fps / 2.5Mbps preset. */
export function buildScreenSharePublishOptions(options?: ScreenShareQuality): TrackPublishOptions {
  const height = options?.height ?? 1080;
  const fps = options?.frameRate ?? 30;
  const isText = options?.contentHint === "text";

  let maxBitrate = 4_000_000;
  if (height >= 1440) {
    maxBitrate = fps >= 60 ? 12_000_000 : fps >= 30 ? 8_000_000 : 4_500_000;
  } else if (height >= 1080) {
    maxBitrate = fps >= 60 ? 7_500_000 : fps >= 30 ? 4_500_000 : 2_500_000;
  } else {
    maxBitrate = fps >= 60 ? 4_000_000 : fps >= 30 ? 2_500_000 : 1_500_000;
  }
  if (isText) maxBitrate = Math.round(maxBitrate * 0.85);

  const codec: VideoCodec = isText ? "vp9" : "h264";
  return {
    videoCodec: codec,
    simulcast: true,
    degradationPreference: isText ? "maintain-resolution" : "maintain-framerate",
    screenShareEncoding: {
      maxBitrate,
      maxFramerate: fps,
      priority: "high",
    },
    screenShareSimulcastLayers: height >= 1080
      ? [{ width: 1280, height: 720, resolution: { width: 1280, height: 720 }, encoding: { maxBitrate: 1_500_000, maxFramerate: Math.min(fps, 30) } }]
      : [],
  };
}

/** Samples live WebRTC stats across active local/remote publications for the HUD. */
export async function sampleCallStats(room: Room | null): Promise<CallTelemetry> {
  if (!room) return EMPTY_CALL_TELEMETRY;
  let rttMs: number | null = null;
  let jitterMs: number | null = null;
  let packetLossPct: number | null = null;
  let videoCodec: string | null = null;
  let audioCodec: string | null = null;
  let videoResolution: string | null = null;
  let videoFps: number | null = null;

  const inspectReport = (report: RTCStatsReport) => {
    const codecs = new Map<string, string>();
    report.forEach((entry) => {
      if (entry.type === "codec" && typeof entry.mimeType === "string") {
        codecs.set(entry.id, entry.mimeType.replace(/^(?:audio|video)\//i, "").toUpperCase());
      }
    });
    report.forEach((entry) => {
      if (entry.type === "candidate-pair" && entry.state === "succeeded" && typeof entry.currentRoundTripTime === "number") {
        rttMs = Math.round(entry.currentRoundTripTime * 1000);
      }
      if (entry.type === "inbound-rtp") {
        if (typeof entry.jitter === "number") jitterMs = Math.round(entry.jitter * 1000);
        const lost = typeof entry.packetsLost === "number" ? entry.packetsLost : 0;
        const recv = typeof entry.packetsReceived === "number" ? entry.packetsReceived : 0;
        if (lost + recv > 0) packetLossPct = Number(((lost / (lost + recv)) * 100).toFixed(1));
        if (entry.kind === "audio" && entry.codecId) audioCodec = codecs.get(entry.codecId) ?? audioCodec;
        if (entry.kind === "video") {
          if (entry.codecId) videoCodec = codecs.get(entry.codecId) ?? videoCodec;
          if (typeof entry.frameWidth === "number" && typeof entry.frameHeight === "number" && entry.frameWidth > 0) {
            videoResolution = `${entry.frameWidth}×${entry.frameHeight}`;
          }
          if (typeof entry.framesPerSecond === "number") videoFps = Math.round(entry.framesPerSecond);
        }
      }
      if (entry.type === "outbound-rtp" && entry.kind === "video" && !videoResolution) {
        if (entry.codecId) videoCodec = codecs.get(entry.codecId) ?? videoCodec;
        if (typeof entry.frameWidth === "number" && typeof entry.frameHeight === "number" && entry.frameWidth > 0) {
          videoResolution = `${entry.frameWidth}×${entry.frameHeight}`;
        }
        if (typeof entry.framesPerSecond === "number") videoFps = Math.round(entry.framesPerSecond);
      }
    });
  };

  try {
    const publications = [
      ...Array.from(room.localParticipant.trackPublications.values()),
      ...Array.from(room.remoteParticipants.values()).flatMap((p) => Array.from(p.trackPublications.values())),
    ];
    for (const pub of publications.slice(0, 6)) {
      const track = pub.track as { getRTCStatsReport?: () => Promise<RTCStatsReport | undefined> } | undefined;
      if (typeof track?.getRTCStatsReport === "function") {
        const report = await track.getRTCStatsReport();
        if (report) inspectReport(report);
      }
    }
  } catch {
    // Ignore transient stats errors during reconnect.
  }

  const quality: CallTelemetry["quality"] = rttMs === null
    ? "unknown"
    : rttMs <= 80 && (packetLossPct ?? 0) < 1
      ? "excellent"
      : rttMs <= 180 && (packetLossPct ?? 0) < 4
        ? "good"
        : "poor";

  return { rttMs, jitterMs, packetLossPct, videoCodec, audioCodec, videoResolution, videoFps, quality };
}
