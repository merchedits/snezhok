import { useEffect, useRef, useState } from "react";
import { Download, FileText, Pause, Play } from "lucide-react";
import type { Attachment, Message } from "@snezhok/contracts";
import { useT } from "../lib/i18n.js";
import { formatBytes } from "../lib/media.js";
import { thumbHashToDataUrl } from "../lib/thumbHash.js";
import { useAppState } from "../state/store.js";

// Singleton voice playback coordinator: starting a new voice note pauses any other playing clip.
let activeVoiceElement: HTMLAudioElement | null = null;

export function AttachmentGrid({ attachments, kind, onImage }: { attachments: Attachment[]; kind: Message["kind"]; onImage: (attachment: Attachment) => void }) {
  if (kind === "voice" || kind === "video-note") {
    const attachment = attachments[0];
    return <>{kind === "voice" ? <VoiceNote attachment={attachment} /> : <VideoNote attachment={attachment} />}
      {attachment && <AttachmentStatus attachment={attachment} />}</>;
  }
  return (
    <div className={`attachment-grid attachment-count-${Math.min(attachments.length, 4)}`}>
      {attachments.map((attachment) => <div key={attachment.id} className="attachment-item"><AttachmentView attachment={attachment} onImage={onImage} /><AttachmentStatus attachment={attachment} /></div>)}
    </div>
  );
}

function AttachmentStatus({ attachment }: { attachment: Attachment }) {
  const t = useT();
  if (attachment.status !== "processing" && attachment.status !== "failed") return null;
  if (attachment.kind === "image" && attachment.status === "processing" && attachment.url) return null;
  return <small className="attachment-status">{t(attachment.status === "processing" ? "Preparing media…" : "Preview unavailable")}</small>;
}

function AttachmentView({ attachment, onImage }: { attachment: Attachment; onImage: (attachment: Attachment) => void }) {
  const autoDownload = useAppState((state) => state.bootstrap?.settings.autoDownloadWifi !== false);
  const placeholder = thumbHashToDataUrl(attachment.thumbHash);
  if (attachment.kind === "image") {
    const { width, height } = attachment;
    const aspectRatio = width && height && width > 0 && height > 0 ? `${width} / ${height}` : "4 / 3";
    return <button className="media-attachment image-attachment" style={{ width: width && width > 0 ? Math.min(width, 420) : 320, ...(placeholder ? { backgroundImage: `url(${placeholder})`, backgroundSize: "cover" } : {}) }}
      onClick={() => onImage(attachment)}>
      <img src={attachment.thumbnailUrl || attachment.url} alt={attachment.filename} style={{ aspectRatio }} loading="lazy" decoding="async" />
    </button>;
  }
  if (attachment.kind === "video") return <video className="media-attachment" src={attachment.url} poster={attachment.thumbnailUrl || placeholder || undefined} controls preload={autoDownload ? "metadata" : "none"} />;
  if (attachment.kind === "audio") return <audio src={attachment.url} controls preload={autoDownload ? "metadata" : "none"} />;
  return <a className="file-attachment" href={attachment.url} download={attachment.filename}><FileText /><span><strong>{attachment.filename}</strong><small>{formatBytes(attachment.bytes)}</small></span><Download /></a>;
}

function VoiceNote({ attachment }: { attachment?: Attachment | undefined }) {
  const t = useT();
  const [speed, setSpeed] = useState(1);
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const [currentSec, setCurrentSec] = useState(0);
  const [durationSec, setDurationSec] = useState(() => (attachment?.durationMs ? attachment.durationMs / 1000 : 0));
  const audioRef = useRef<HTMLAudioElement>(null);
  const bars = attachment?.waveform?.length ? attachment.waveform : Array<number>(48).fill(0);
  useEffect(() => { if (audioRef.current) audioRef.current.playbackRate = speed; }, [speed]);
  useEffect(() => () => {
    if (audioRef.current && activeVoiceElement === audioRef.current) activeVoiceElement = null;
  }, []);
  if (!attachment) return null;
  const toggle = async () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) {
      if (activeVoiceElement && activeVoiceElement !== audio) activeVoiceElement.pause();
      activeVoiceElement = audio;
      try { await audio.play(); } catch { setPlaying(false); }
    } else audio.pause();
  };
  const seekTo = (event: React.MouseEvent<HTMLDivElement>) => {
    const audio = audioRef.current;
    if (!audio || !Number.isFinite(audio.duration) || audio.duration <= 0) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left) / Math.max(1, rect.width)));
    audio.currentTime = ratio * audio.duration;
    setProgress(ratio);
    setCurrentSec(audio.currentTime);
  };
  return (
    <div className="voice-note">
      <button aria-label={playing ? t("Pause voice note") : t("Play voice note")} onClick={() => void toggle()}>{playing ? <Pause /> : <Play />}</button>
      <div className="waveform is-seekable" role="slider" tabIndex={0} aria-label={t("Seek voice note")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)} onClick={seekTo}>
        {bars.map((amplitude, index) => <i key={index} style={{ height: `${Math.max(3, Math.min(30, 3 + amplitude * 0.27))}px`, background: (index + 1) / bars.length <= progress ? "var(--action)" : "var(--muted)" }} />)}
      </div>
      <span className="voice-duration">{formatSeconds(playing ? currentSec : durationSec || currentSec)}</span>
      <audio
        ref={audioRef}
        src={attachment.url}
        preload="metadata"
        onLoadedMetadata={(event) => { if (Number.isFinite(event.currentTarget.duration)) setDurationSec(event.currentTarget.duration); }}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => { setPlaying(false); setProgress(0); setCurrentSec(0); if (activeVoiceElement === audioRef.current) activeVoiceElement = null; }}
        onTimeUpdate={(event) => {
          const audio = event.currentTarget;
          setCurrentSec(audio.currentTime);
          setProgress(audio.duration > 0 ? audio.currentTime / audio.duration : 0);
        }}
      />
      <button className="speed-button" onClick={() => setSpeed(speed === 1 ? 1.5 : speed === 1.5 ? 2 : 1)}>{speed}x</button>
    </div>
  );
}

function formatSeconds(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function VideoNote({ attachment }: { attachment?: Attachment | undefined }) {
  if (!attachment) return null;
  return <video className="video-note" src={attachment.url} poster={attachment.thumbnailUrl || undefined} controls playsInline preload="metadata" />;
}
