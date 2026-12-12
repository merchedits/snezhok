import { useT } from "../lib/i18n.js";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Camera, CameraOff, ChevronDown, HeadphoneOff, Headphones, Maximize2, Mic, MicOff,
  MonitorUp, MoreHorizontal, PhoneOff, Settings2, Signal, Volume2, VolumeX,
} from "lucide-react";
import type { Participant, TrackPublication } from "livekit-client";
import { EMPTY_CALL_TELEMETRY, sampleCallStats, type CallTelemetry } from "../lib/callQuality.js";
import { useApp } from "../state/AppContext.js";
import { useCall } from "../state/CallContext.js";
import { useAppState } from "../state/store.js";
import { useDismissPopover } from "./useDismissPopover.js";
import { CallAudio } from "./CallAudio.js";
import { CallDuration } from "./CallDuration.js";
import { CallDevices } from "./CallDevices.js";
import { Avatar } from "./ui.js";

export function CallSurface() {
  const t = useT();
  const app = useApp("setSettingsOpen", "announce");
  const call = useCall();
  const direct = useAppState((state) => state.bootstrap?.conversations.find((item) => item.id === call.roomId && item.kind === "direct"));
  const self = useAppState((state) => state.bootstrap?.me.id);
  const peer = direct?.participants.find((item) => item.id !== self);
  const [panel, setPanel] = useState<"devices" | "quality" | "hang-up" | "stats" | null>(null);
  const [resolution, setResolution] = useState("1080");
  const [frameRate, setFrameRate] = useState("60");
  const [optimize, setOptimize] = useState<"motion" | "text">("motion");
  const [shareAudio, setShareAudio] = useState(true);
  const [audioBlocked, setAudioBlocked] = useState(false);
  const [telemetry, setTelemetry] = useState<CallTelemetry>(EMPTY_CALL_TELEMETRY);
  const surfaceRef = useRef<HTMLElement>(null);
  const statsAnchor = useRef<HTMLDivElement>(null);
  const panelAnchor = useRef<HTMLDivElement>(null);
  const closePanel = useCallback(() => setPanel(null), []);
  const togglePanel = (next: NonNullable<typeof panel>) => setPanel((current) => current === next ? null : next);
  useDismissPopover(panelAnchor, panel !== null && panel !== "stats", closePanel);
  useDismissPopover(statsAnchor, panel === "stats", closePanel);
  useEffect(closePanel, [closePanel, call.roomId, call.surfaceOpen]);

  useEffect(() => {
    const room = call.room;
    if (!room) { setAudioBlocked(false); setTelemetry(EMPTY_CALL_TELEMETRY); return; }
    const check = () => setAudioBlocked(!room.canPlaybackAudio);
    check();
    room.on("audioPlaybackChanged" as import("livekit-client").RoomEvent.AudioPlaybackStatusChanged, check);
    let active = true;
    const sample = async () => {
      const stats = await sampleCallStats(room);
      if (active) setTelemetry(stats);
    };
    if (call.surfaceOpen) void sample();
    const poll = call.surfaceOpen ? window.setInterval(sample, 3_000) : undefined;
    return () => {
      active = false;
      window.clearInterval(poll);
      room.off("audioPlaybackChanged" as import("livekit-client").RoomEvent.AudioPlaybackStatusChanged, check);
    };
  }, [call.room, call.surfaceOpen]);

  const audio = (
    <CallAudio
      participants={call.participants}
      localIdentity={call.room?.localParticipant.identity}
      deafened={call.deafened}
      volumes={call.participantVolumes}
      localMutedIds={call.localMutedIds}
    />
  );
  if (!call.surfaceOpen || !call.roomId) return <>{audio}{null}</>;

  // Keep cameras visible while someone shares a screen.
  const screenTiles = (call.status === "failed" ? [] : call.participants).flatMap((participant) => {
    const pub = Array.from(participant.trackPublications.values())
      .find((p) => !p.isMuted && p.track?.kind === "video" && p.source === "screen_share");
    return pub ? [{ participant, publication: pub }] : [];
  });

  const ready = call.status === "connected";
  const oneToOne = Boolean(direct && !screenTiles.length && call.participants.length <= 2);
  const waiting = call.status === "failed" || !call.participants.length || (oneToOne && call.participants.length === 1 && !call.cameraEnabled);
  return (
    <>
      {audio}
      <section ref={surfaceRef} className={`call-surface ${screenTiles.length ? "has-stage" : ""}`} aria-label={t("Call in {title}", { title: call.title })}>
        <header className="call-header">
          <div>
            <strong>{call.title}</strong>
            <small>
              {call.connectedAt !== null && call.status !== "failed" && <CallDuration connectedAt={call.connectedAt} />}
              {call.status === "connected" ? (call.participants.length < 2 ? t("Waiting for others") : direct ? t("connected") : t("{count} connected", { count: call.participants.length }))
                : t(call.status)}
            </small>
          </div>
          <div className="call-header-actions">
            <div ref={statsAnchor}>
              <button type="button" className="button button-secondary" onClick={() => togglePanel("stats")}
                title={t("Connection info")} aria-label={t("Connection info")} aria-expanded={panel === "stats"}>
                <Signal size={18} />
              </button>
              {panel === "stats" && <dl className="call-stats-hud">
                <dt>{t("Latency")}</dt><dd>{telemetry.rttMs === null ? "—" : t("{value} ms", { value: telemetry.rttMs })}</dd>
                <dt>{t("Jitter")}</dt><dd>{telemetry.jitterMs === null ? "—" : t("{value} ms", { value: telemetry.jitterMs })}</dd>
                <dt>{t("Packet loss")}</dt><dd>{telemetry.packetLossPct === null ? "—" : telemetry.packetLossPct + "%"}</dd>
                <dt>{t("Audio")}</dt><dd>{telemetry.audioCodec ?? "—"}</dd>
                <dt>{t("Video")}</dt><dd>{telemetry.videoCodec ?? "—"} {telemetry.videoResolution}</dd>
              </dl>}
            </div>
            {document.fullscreenEnabled && <button type="button" className="button button-secondary" onClick={() => {
              if (document.fullscreenElement) void document.exitFullscreen().catch(() => app.announce(t("Could not switch fullscreen mode.")));
              else void surfaceRef.current?.requestFullscreen?.().catch(() => app.announce(t("Could not switch fullscreen mode.")));
            }} aria-label={t("Fullscreen")}><Maximize2 size={16} /></button>}
            <button className="button button-secondary" aria-label={t("Return to chat")} onClick={() => call.setSurfaceOpen(false)}><ChevronDown />{t("Return to chat")}</button>
          </div>
        </header>

        {screenTiles.length > 0 && (
          <div className="call-stage">
            {screenTiles.map(({ participant, publication }) => (
              <ScreenStageTile key={`${participant.identity}:screen`} participant={participant} publication={publication} />
            ))}
          </div>
        )}

        <div className={`participant-grid ${oneToOne && call.participants.length === 2 ? "direct-pair" : ""} participant-count-${Math.min(call.participants.length, 6)}`}>
          {waiting && <div className="call-waiting" role="status">
            <Avatar user={peer} name={call.title} size={96} />
            <strong>{call.title}</strong>
            {call.status === "failed" && <div role="alert" className="call-failure">
              <span>{t(call.error ?? "Call connection failed.")}</span>
              {call.error !== "Call ended." && <button className="button button-primary" onClick={() => void call.retry()}>{t("Retry")}</button>}
            </div>}
          </div>}
          {!waiting && call.participants.map((participant) => (
            <ParticipantTile
              key={participant.identity}
              participant={participant}
              active={call.activeSpeakerIds.has(participant.identity)}
              localIdentity={call.room?.localParticipant.identity || ""}
              volume={call.participantVolumes[participant.identity] ?? 1}
              localMuted={call.localMutedIds.has(participant.identity)}
              onVolumeChange={(v) => call.setParticipantVolume(participant.identity, v)}
              onToggleLocalMute={() => call.toggleLocalMute(participant.identity)}
            />
          ))}
        </div>

        {call.status === "reconnecting" && <div role="status" className="call-state-banner">{t("Reconnecting...")}</div>}
        {audioBlocked && <button className="button button-secondary call-enable-audio" onClick={() => void call.room?.startAudio().catch(() => app.announce(t("Allow audio playback and try again.")))}>{t("Enable call audio")}</button>}

        <div className="call-controls" aria-label={t("Call controls")}>
          <CallControl disabled={!ready} label={call.muted ? t("Unmute") : t("Mute")} active={call.muted} onClick={() => void call.toggleMute()} icon={call.muted ? <MicOff /> : <Mic />} />
          <CallControl disabled={!ready} label={call.deafened ? t("Undeafen") : t("Deafen")} active={call.deafened} onClick={() => void call.toggleDeafen()} icon={call.deafened ? <HeadphoneOff /> : <Headphones />} />
          <CallControl disabled={!ready} label={call.cameraEnabled ? t("Stop camera") : t("Camera")} active={call.cameraEnabled} onClick={() => void call.toggleCamera()} icon={call.cameraEnabled ? <Camera /> : <CameraOff />} />
          <CallControl disabled={!ready} label={call.screenSharing ? t("Stop sharing") : t("Share")} active={call.screenSharing} onClick={() => {
            const height = Number(resolution);
            void call.toggleScreenShare({ width: Math.round(height * 16 / 9), height, frameRate: Number(frameRate), contentHint: optimize, audio: shareAudio });
          }} icon={<MonitorUp />} />
          <div ref={panelAnchor} className="call-extra-controls">
            <div className="call-more-anchor">
              <CallControl label={t("Devices")} active={panel === "devices"} expanded={panel === "devices"} onClick={() => togglePanel("devices")} icon={<Volume2 />} />
              {panel === "devices" && <div className="call-quality-menu"><strong>{t("Devices")}</strong><CallDevices /></div>}
            </div>
            <div className="call-more-anchor">
              <CallControl label={t("More")} active={panel === "quality"} expanded={panel === "quality"} onClick={() => togglePanel("quality")} icon={<MoreHorizontal />} />
              {panel === "quality" && <div className="call-quality-menu">
                <strong>{t("Screen share")}</strong>
                <label>{t("Resolution")}<select value={resolution} onChange={(e) => setResolution(e.target.value)}><option value="720">720p</option><option value="1080">1080p</option><option value="1440">1440p</option></select></label>
                <label>{t("Frame rate")}<select value={frameRate} onChange={(e) => setFrameRate(e.target.value)}><option value="15">{t("15 fps")}</option><option value="30">{t("30 fps")}</option><option value="60">{t("60 fps")}</option></select></label>
                <label>{t("Optimize for")}<select value={optimize} onChange={(e) => setOptimize(e.target.value === "text" ? "text" : "motion")}><option value="motion">{t("Motion")}</option><option value="text">{t("Text")}</option></select></label>
                <label className="checkbox-row"><input type="checkbox" checked={shareAudio} onChange={(e) => setShareAudio(e.target.checked)} />{t("Share system audio")}</label>
                <button type="button" onClick={() => { closePanel(); app.setSettingsOpen(true, "voice"); }}><Settings2 />{t("Voice settings")}</button>
              </div>}
            </div>
            <div className="call-more-anchor">
              <CallControl label={t("Hang up")} danger expanded={call.canEnd && !direct ? panel === "hang-up" : undefined} onClick={() => {
                if (call.canEnd && !direct) togglePanel("hang-up");
                else void call.leave();
              }} icon={<PhoneOff />} />
              {panel === "hang-up" && <div className="call-quality-menu call-end-menu">
                <button type="button" onClick={() => { closePanel(); void call.leave(); }}>{t("Leave call")}</button>
                <button type="button" className="danger-text" onClick={() => { closePanel(); void call.leave({ endForEveryone: true }); }}>{t("End for everyone")}</button>
              </div>}
            </div>
          </div>
        </div>
      </section>
    </>
  );
}

function CallControl({ label, icon, onClick, disabled, active = false, danger = false, expanded }: { label: string; icon: React.ReactNode; onClick: () => void; disabled?: boolean; active?: boolean; danger?: boolean; expanded?: boolean | undefined }) {
  return <button type="button" disabled={disabled} title={label} aria-label={label} aria-expanded={expanded} aria-pressed={expanded === undefined && !danger ? active : undefined} className={`call-control ${active ? "is-active" : ""} ${danger ? "is-danger" : ""}`} onClick={onClick}>{icon}</button>;
}

function ScreenStageTile({ participant, publication }: { participant: Participant; publication: TrackPublication }) {
  const t = useT();
  const videoRef = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const el = videoRef.current; const track = publication.track;
    if (!el || !track) return;
    track.attach(el);
    return () => { track.detach(el); };
  }, [publication.track]);
  return (
    <article className="participant-tile is-screen is-stage">
      <video ref={videoRef} autoPlay playsInline muted />
      <span className="participant-name">{participant.name || participant.identity} · {t("Screen")}</span>
    </article>
  );
}

function ParticipantTile({
  participant, active, localIdentity, volume, localMuted, onVolumeChange, onToggleLocalMute,
}: {
  participant: Participant; active: boolean; localIdentity: string;
  volume: number; localMuted: boolean; onVolumeChange: (v: number) => void; onToggleLocalMute: () => void;
}) {
  const t = useT();
  const videoRef = useRef<HTMLVideoElement>(null);
  const publications = Array.from(participant.trackPublications.values());
  const video = publications.find((p) => !p.isMuted && p.track?.kind === "video" && p.source !== "screen_share");
  const audio = publications.find((p) => p.source === "microphone");
  const metadata = parseMetadata(participant.metadata);
  const isLocal = participant.identity === localIdentity;

  useEffect(() => {
    const el = videoRef.current; const track = video?.track;
    if (!el || !track) return;
    track.attach(el);
    return () => { track.detach(el); };
  }, [video?.track]);

  const name = metadata.displayName || participant.name || participant.identity;
  return (
    <article className={`participant-tile ${isLocal ? "is-self" : ""} ${active ? "is-speaking" : ""}`}>
      {video ? <video ref={videoRef} autoPlay playsInline muted /> : <Avatar name={name} url={metadata.avatarUrl} color={metadata.avatarColor} size={80} />}
      <span className="participant-name">{name}{isLocal ? t(" (you)") : ""}</span>
      {(!audio || audio.isMuted) && <MicOff className="participant-muted" aria-label={t("Muted")} />}
      {!isLocal && (
        <div className="participant-volume-bar" aria-label={t("User volume")}>
          <button type="button" onClick={onToggleLocalMute} aria-label={localMuted ? t("Unmute user") : t("Mute user")}>
            {localMuted ? <VolumeX size={14} /> : <Volume2 size={14} />}
          </button>
          <input type="range" min={0} max={2} step={0.05} value={localMuted ? 0 : volume} onChange={(e) => onVolumeChange(Number(e.target.value))} aria-label={t("{name} volume", { name })} />
          <span>{Math.round((localMuted ? 0 : volume) * 100)}%</span>
        </div>
      )}
    </article>
  );
}

function parseMetadata(metadata?: string) {
  try { return JSON.parse(metadata || "{}") as { displayName?: string; avatarUrl?: string; avatarColor?: string }; }
  catch { return {} as { displayName?: string; avatarUrl?: string; avatarColor?: string }; }
}
