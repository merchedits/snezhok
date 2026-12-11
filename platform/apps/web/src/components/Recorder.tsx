import { useT } from "../lib/i18n.js";
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { Lock, Mic, Send, Trash2, Video } from "lucide-react";
import { IconButton } from "./ui.js";

export function RecordControl({ disabled, onRecorded, onError }: { disabled: boolean; onRecorded: (file: File, kind: "voice" | "video-note") => Promise<void>; onError?: (message: string) => void }) {
  const t = useT();
  const [kind, setKind] = useState<"voice" | "video-note">("voice");
  const [recording, setRecording] = useState(false);
  const [locked, setLocked] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const previewVideoRef = useRef<HTMLVideoElement | null>(null);
  const chunks = useRef<Blob[]>([]);
  const timer = useRef<number | null>(null);
  const clock = useRef<number | null>(null);
  const origin = useRef({ x: 0, y: 0 });
  const intent = useRef<"none" | "send" | "cancel">("none");
  const releaseRequested = useRef(false);
  const starting = useRef(false);
  const disposed = useRef(false);
  const generation = useRef(0);

  const cleanup = (updateUi = true) => {
    if (clock.current) window.clearInterval(clock.current);
    clock.current = null;
    stream.current?.getTracks().forEach((track) => track.stop());
    stream.current = null;
    recorder.current = null;
    starting.current = false;
    if (updateUi && !disposed.current) {
      setRecording(false);
      setLocked(false);
      setElapsed(0);
    }
  };

  useEffect(() => {
    disposed.current = false;
    return () => {
    disposed.current = true;
    generation.current += 1;
      intent.current = "cancel";
      if (timer.current) window.clearTimeout(timer.current);
      timer.current = null;
      const activeRecorder = recorder.current;
      if (activeRecorder) {
        activeRecorder.ondataavailable = null;
        activeRecorder.onstop = null;
        if (activeRecorder.state === "recording") activeRecorder.stop();
      }
      cleanup(false);
    };
  }, []);

  const start = async () => {
    const operation = ++generation.current;
    starting.current = true;
    try {
      const activeStream = await navigator.mediaDevices.getUserMedia(kind === "voice" ? { audio: true } : { audio: true, video: { width: 720, height: 720 } });
      if (disposed.current || operation !== generation.current || intent.current === "cancel") {
        activeStream.getTracks().forEach((track) => track.stop());
        cleanup();
        return;
      }
      stream.current = activeStream;
      if (previewVideoRef.current && kind === "video-note") {
        previewVideoRef.current.srcObject = activeStream;
      }
      const selected = pickRecorderFormat(kind);
      const activeRecorder = selected.mimeType ? new MediaRecorder(activeStream, { mimeType: selected.mimeType }) : new MediaRecorder(activeStream);
      const effectiveMime = activeRecorder.mimeType || selected.mimeType || (kind === "voice" ? "audio/webm" : "video/webm");
      recorder.current = activeRecorder;
      chunks.current = [];
      activeRecorder.ondataavailable = (event) => { if (event.data.size) chunks.current.push(event.data); };
      activeRecorder.onstop = () => {
        const shouldSend = !disposed.current && intent.current !== "cancel" && chunks.current.length > 0;
        const blob = new Blob(chunks.current, { type: effectiveMime });
        cleanup();
        if (shouldSend) {
          const extension = effectiveMime.includes("mp4") ? (kind === "voice" ? "m4a" : "mp4") : effectiveMime.includes("ogg") ? "ogg" : "webm";
          void onRecorded(new File([blob], `${kind}-${Date.now()}.${extension}`, { type: effectiveMime }), kind);
        }
      };
      activeRecorder.start(250);
      starting.current = false;
      setRecording(true);
      const startedAt = Date.now();
      clock.current = window.setInterval(() => setElapsed(Date.now() - startedAt), 200);
      if (releaseRequested.current) stop(intent.current !== "send");
    } catch {
      cleanup();
      onError?.(kind === "voice" ? "Allow microphone access to record a voice note." : "Allow camera and microphone access to record a video note.");
    }
  };

  const stop = (cancel: boolean) => {
    if (cancel || intent.current !== "cancel") intent.current = cancel ? "cancel" : "send";
    if (recorder.current?.state === "recording") recorder.current.stop();
    else releaseRequested.current = true;
  };

  const pointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (disabled || recording || starting.current || timer.current !== null) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    origin.current = { x: event.clientX, y: event.clientY };
    intent.current = "none";
    releaseRequested.current = false;
    timer.current = window.setTimeout(() => { timer.current = null; void start(); }, 220);
  };

  const pointerMove = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (!recording) return;
    const dx = event.clientX - origin.current.x;
    const dy = event.clientY - origin.current.y;
    if (dx < -80) stop(true);
    if (dy < -80) setLocked(true);
  };

  const pointerUp = () => {
    const tapped = timer.current !== null;
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = null;
    if (tapped) {
      setKind((current) => current === "voice" ? "video-note" : "voice");
      return;
    }
    if (starting.current) {
      if (intent.current !== "cancel") intent.current = "send";
      releaseRequested.current = true;
      return;
    }
    if (!locked) stop(false);
  };

  useEffect(() => {
    if (recording && kind === "video-note" && previewVideoRef.current && stream.current) {
      previewVideoRef.current.srcObject = stream.current;
    }
  }, [recording, kind]);

  return <>
    {recording && kind === "video-note" && (
      <div className="video-note-preview" aria-label={t("Video note preview")}>
        <video ref={previewVideoRef} autoPlay playsInline muted />
      </div>
    )}
    {recording && locked && <div className="locked-recorder"><span className="recording-dot" /><time>{formatElapsed(elapsed)}</time><Lock /><IconButton label={t("Delete recording")} onClick={() => stop(true)}><Trash2 /></IconButton><IconButton label={t("Send recording")} className="send-button" onClick={() => stop(false)}><Send /></IconButton></div>}
    <button type="button" className={`icon-button record-button ${recording ? "is-recording" : ""}`} aria-label={recording ? t("Release to send, slide left to cancel, or slide up to lock") : kind === "voice" ? t("Hold to record voice note. Tap for video note.") : t("Hold to record video note. Tap for voice note.")} disabled={disabled} onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerUp} onPointerCancel={() => {
      if (timer.current !== null) window.clearTimeout(timer.current);
      timer.current = null;
      stop(true);
    }}>{kind === "voice" ? <Mic /> : <Video />}{recording && !locked && <span className="recording-time">{formatElapsed(elapsed)}</span>}</button>
  </>;
}

function pickRecorderFormat(kind: "voice" | "video-note"): { mimeType: string | null } {
  const candidates = kind === "voice"
    ? ["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/mp4;codecs=mp4a.40.2", "audio/mp4", "audio/webm"]
    : ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/mp4;codecs=avc1,mp4a.40.2", "video/mp4", "video/webm"];
  if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") {
    return { mimeType: null };
  }
  const supported = candidates.find((candidate) => MediaRecorder.isTypeSupported(candidate));
  return { mimeType: supported ?? null };
}

function formatElapsed(milliseconds: number) {
  const seconds = Math.floor(milliseconds / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
