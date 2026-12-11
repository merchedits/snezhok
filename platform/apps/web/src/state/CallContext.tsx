import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type PropsWithChildren } from "react";
import type { Participant, Room } from "livekit-client";
import type { CallUpdatePayload, Id } from "@snezhok/contracts";
import { api } from "../lib/api.js";
import type { EnhancedMicChain } from "../lib/audioProcessor.js";
import { preferredDevice, supportsAudioOutput } from "../lib/callDevices.js";
import { applyMicrophoneProfile, type BeforeLogoutDetail, type CallContextValue, type CallStatus, type JoinOptions, type WakeLockHandle } from "../lib/callMic.js";
import { buildScreenSharePublishOptions, type ScreenShareQuality } from "../lib/callQuality.js";
import { desktop } from "../lib/desktopBridge.js";
import { useAppState } from "./store.js";
import { useApp } from "./AppContext.js";

export type { CallStatus, ScreenShareQuality };
const CallContext = createContext<CallContextValue | null>(null);

export function CallProvider({ children }: PropsWithChildren) {
  const app = useApp("status", "announce");
  const voice = useAppState((state) => state.bootstrap?.settings);
  const [room, setRoom] = useState<Room | null>(null);
  const roomRef = useRef<Room | null>(null);
  const streamIdRef = useRef<Id | null>(null);
  const callIdRef = useRef<Id | null>(null);
  const micChainRef = useRef<EnhancedMicChain | null>(null);
  const wakeLockRef = useRef<WakeLockHandle | null>(null);
  const remotelyEndedCalls = useRef(new Set<Id>());
  const generation = useRef(0);
  const lastJoin = useRef<{ streamId: Id; title: string; options: JoinOptions } | null>(null);
  const joinOperation = useRef<{ roomId: Id; promise: Promise<void> } | null>(null);
  const [roomId, setRoomId] = useState<Id | null>(null);
  const [canEnd, setCanEnd] = useState(false);
  const [title, setTitle] = useState("");
  const [status, setStatus] = useState<CallStatus>("idle");
  const [connectedAt, setConnectedAt] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [participants, setParticipants] = useState<Participant[]>([]);
  const [activeSpeakerIds, setActiveSpeakerIds] = useState<Set<string>>(new Set());
  const [muted, setMuted] = useState(false);
  const [deafened, setDeafened] = useState(false);
  const [cameraEnabled, setCameraEnabled] = useState(false);
  const [screenSharing, setScreenSharing] = useState(false);
  const [surfaceOpen, setSurfaceOpen] = useState(false);
  const [participantVolumes, setParticipantVolumes] = useState<Record<string, number>>({});
  const [localMutedIds, setLocalMutedIds] = useState<Set<string>>(new Set());

  const markConnected = useCallback(() => {
    const now = Date.now();
    setConnectedAt((current) => current ?? now);
    setStatus("connected");
  }, []);

  const updateParticipants = useCallback((nextRoom: Room) => {
    setParticipants([nextRoom.localParticipant, ...Array.from(nextRoom.remoteParticipants.values())]);
    setMuted(!nextRoom.localParticipant.isMicrophoneEnabled);
    setCameraEnabled(nextRoom.localParticipant.isCameraEnabled);
    setScreenSharing(nextRoom.localParticipant.isScreenShareEnabled);
  }, []);

  const releaseWakeLock = useCallback(() => {
    const lock = wakeLockRef.current;
    wakeLockRef.current = null;
    if (lock) void lock.release().catch(() => undefined);
  }, []);

  const resetState = useCallback(() => {
    micChainRef.current?.dispose();
    micChainRef.current = null;
    releaseWakeLock();
    setRoom(null); setRoomId(null); setCanEnd(false); setTitle(""); setStatus("idle");
    setConnectedAt(null); setError(null); setParticipants([]); setActiveSpeakerIds(new Set());
    setMuted(false); setDeafened(false); setCameraEnabled(false); setScreenSharing(false); setSurfaceOpen(false);
  }, [releaseWakeLock]);

  const enableMicWithProfile = useCallback(async (activeRoom: Room, enable: boolean) => {
    micChainRef.current = await applyMicrophoneProfile(activeRoom, enable, voice, micChainRef.current);
  }, [voice]);

  const clearCall = useCallback(async (options: { endForEveryone?: boolean; notifyServer?: boolean } = {}) => {
    generation.current += 1;
    const activeRoom = roomRef.current;
    const activeCallId = callIdRef.current;
    const pendingJoin = joinOperation.current?.promise;
    roomRef.current = null; streamIdRef.current = null; callIdRef.current = null; joinOperation.current = null;
    activeRoom?.removeAllListeners();
    resetState();
    await Promise.resolve(activeRoom?.disconnect()).catch(() => undefined);
    await pendingJoin?.catch(() => undefined);
    if (activeCallId && options.notifyServer !== false) {
      const notify = options.endForEveryone ? api.endCall(activeCallId) : api.leaveCall(activeCallId);
      await notify.catch(() => app.announce("Could not update the call on the server."));
    }
  }, [app.announce, resetState]);

  const leave = useCallback((options: { endForEveryone?: boolean } = {}) => clearCall(options), [clearCall]);

  const join = useCallback(async (nextRoomId: Id, nextTitle: string, options: JoinOptions = {}) => {
    if (roomRef.current && streamIdRef.current === nextRoomId) { setSurfaceOpen(true); return; }
    if (joinOperation.current?.roomId === nextRoomId) { setSurfaceOpen(true); return joinOperation.current.promise; }
    if (roomRef.current || joinOperation.current) await leave();
    const currentGeneration = ++generation.current;
    setStatus("connecting"); setError(null); lastJoin.current = { streamId: nextRoomId, title: nextTitle, options };
    streamIdRef.current = nextRoomId; setRoomId(nextRoomId); setTitle(nextTitle); setSurfaceOpen(true);

    const operation = (async () => {
      let nextRoom: Room | null = null;
      let issuedCallId: Id | null = null;
      try {
        const { DisconnectReason, Room: LiveKitRoom, RoomEvent } = await import("livekit-client");
        if (generation.current !== currentGeneration) return;
        nextRoom = new LiveKitRoom({
          adaptiveStream: true,
          dynacast: true,
          publishDefaults: { dtx: true, red: true, simulcast: true, videoCodec: "vp9", backupCodec: true },
        });
        const active = () => generation.current === currentGeneration && roomRef.current === nextRoom;
        const refresh = () => { if (active()) updateParticipants(nextRoom!); };
        for (const ev of [RoomEvent.ParticipantConnected, RoomEvent.ParticipantDisconnected, RoomEvent.TrackSubscribed, RoomEvent.TrackUnsubscribed, RoomEvent.TrackMuted, RoomEvent.TrackUnmuted, RoomEvent.TrackPublished, RoomEvent.TrackUnpublished, RoomEvent.LocalTrackPublished, RoomEvent.LocalTrackUnpublished]) {
          nextRoom.on(ev, refresh);
        }
        nextRoom.on(RoomEvent.ActiveSpeakersChanged, (speakers) => { if (active()) setActiveSpeakerIds(new Set(speakers.map((s) => s.identity))); });
        nextRoom.on(RoomEvent.Reconnecting, () => { if (active()) setStatus("reconnecting"); });
        nextRoom.on(RoomEvent.Reconnected, () => { if (active()) { refresh(); markConnected(); } });
        nextRoom.on(RoomEvent.Disconnected, (reason) => {
          if (!active()) return;
          const remote = reason === DisconnectReason.ROOM_DELETED || reason === DisconnectReason.PARTICIPANT_REMOVED ||
            reason === DisconnectReason.DUPLICATE_IDENTITY || reason === DisconnectReason.ROOM_CLOSED;
          if (remote) { void clearCall({ notifyServer: false }); return; }
          roomRef.current = null;
          setRoom(null);
          setStatus("failed");
          setError("Call disconnected. You can reconnect or leave.");
        });

        const credentials = await api.callToken(nextRoomId, { video: options.video ?? false, ...(options.expectedCallId ? { expectedCallId: options.expectedCallId } : {}) });
        issuedCallId = credentials.callId;
        if (remotelyEndedCalls.current.has(credentials.callId)) { generation.current += 1; resetState(); return; }
        if (generation.current !== currentGeneration) {
          if (!options.expectedCallId || !remotelyEndedCalls.current.has(options.expectedCallId)) await api.leaveCall(credentials.callId).catch(() => undefined);
          return;
        }
        callIdRef.current = credentials.callId; roomRef.current = nextRoom; setRoom(nextRoom); setCanEnd(credentials.canEnd);
        await nextRoom.connect(credentials.url, credentials.token, { autoSubscribe: true });
        if (!active()) { await Promise.resolve(nextRoom.disconnect()).catch(() => undefined); return; }
        const wakeApi = (navigator as unknown as { wakeLock?: { request: (type: "screen") => Promise<WakeLockHandle> } }).wakeLock;
        if (wakeApi) void wakeApi.request("screen").then((l) => { wakeLockRef.current = l; }).catch(() => undefined);
        const speaker = preferredDevice("audiooutput");
        if (supportsAudioOutput() && speaker !== "default") {
          await nextRoom.switchActiveDevice("audiooutput", speaker).catch(() => app.announce("Could not use the selected speaker."));
        }
        if (!active()) return;
        try { await enableMicWithProfile(nextRoom, !voice?.pushToTalk); } catch { if (active()) app.announce("Could not change the microphone."); }
        if (!active()) return;
        if (options.video) {
          const camera = preferredDevice("videoinput");
          try { await nextRoom.localParticipant.setCameraEnabled(true, camera !== "default" ? { deviceId: { ideal: camera } } : undefined); }
          catch { if (active()) app.announce("Could not change the camera."); }
        }
        if (active()) { updateParticipants(nextRoom); markConnected(); }
      } catch (cause) {
        nextRoom?.removeAllListeners();
        await Promise.resolve(nextRoom?.disconnect()).catch(() => undefined);
        if (generation.current !== currentGeneration) return;
        if (issuedCallId) await api.leaveCall(issuedCallId).catch(() => undefined);
        if (generation.current !== currentGeneration) return;
        roomRef.current = null; callIdRef.current = null; setRoom(null); setCanEnd(false); setParticipants([]); setConnectedAt(null); setStatus("failed");
        setError(options.expectedCallId && cause instanceof Error && "status" in cause && [404, 409].includes(Number(cause.status)) ? "Call ended." : "Call connection failed.");
      }
    })().finally(() => { if (joinOperation.current?.promise === operation) joinOperation.current = null; });
    joinOperation.current = { roomId: nextRoomId, promise: operation };
    return operation;
  }, [app.announce, clearCall, enableMicWithProfile, leave, markConnected, resetState, updateParticipants, voice?.pushToTalk]);

  const toggleMute = useCallback(async () => {
    const activeRoom = roomRef.current;
    if (!activeRoom) return;
    const nextMuted = !muted;
    try {
      await enableMicWithProfile(activeRoom, !nextMuted);
      if (!nextMuted && deafened) setDeafened(false);
      if (roomRef.current === activeRoom) updateParticipants(activeRoom);
    } catch { app.announce("Could not change the microphone."); }
  }, [app.announce, deafened, enableMicWithProfile, muted, updateParticipants]);

  const toggleDeafen = useCallback(async () => {
    const nextDeafened = !deafened;
    setDeafened(nextDeafened);
    const activeRoom = roomRef.current;
    if (nextDeafened && activeRoom && !muted) {
      await enableMicWithProfile(activeRoom, false).catch(() => undefined);
      if (roomRef.current === activeRoom) updateParticipants(activeRoom);
    }
  }, [deafened, enableMicWithProfile, muted, updateParticipants]);

  const toggleCamera = useCallback(async () => {
    const activeRoom = roomRef.current;
    if (!activeRoom) return;
    const camera = preferredDevice("videoinput");
    try {
      await activeRoom.localParticipant.setCameraEnabled(!cameraEnabled, !cameraEnabled && camera !== "default" ? { deviceId: { ideal: camera } } : undefined);
      if (roomRef.current === activeRoom) updateParticipants(activeRoom);
    } catch { app.announce("Could not change the camera."); }
  }, [app.announce, cameraEnabled, updateParticipants]);

  const toggleScreenShare = useCallback(async (options?: ScreenShareQuality) => {
    const activeRoom = roomRef.current;
    if (!activeRoom) return;
    const next = !screenSharing;
    try {
      await activeRoom.localParticipant.setScreenShareEnabled(
        next,
        next ? { audio: options?.audio !== false, ...(options ? { resolution: { width: options.width, height: options.height, frameRate: options.frameRate }, contentHint: options.contentHint } : {}) } : undefined,
        next ? buildScreenSharePublishOptions(options) : undefined,
      );
      if (roomRef.current === activeRoom) updateParticipants(activeRoom);
    } catch { app.announce("Could not share the screen."); }
  }, [app.announce, screenSharing, updateParticipants]);

  const setParticipantVolume = useCallback((identity: string, volume: number) => {
    setParticipantVolumes((prev) => ({ ...prev, [identity]: Math.max(0, Math.min(2, volume)) }));
  }, []);

  const toggleLocalMute = useCallback((identity: string) => {
    setLocalMutedIds((prev) => {
      const next = new Set(prev);
      if (next.has(identity)) next.delete(identity); else next.add(identity);
      return next;
    });
  }, []);

  useEffect(() => { if (app.status !== "ready" && (streamIdRef.current || joinOperation.current)) void clearCall({ notifyServer: false }); }, [app.status, clearCall]);
  useEffect(() => {
    const beforeLogout = (event: Event) => { (event as CustomEvent<BeforeLogoutDetail>).detail?.waitUntil(leave()); };
    const callUpdated = (event: Event) => {
      const payload = (event as CustomEvent<CallUpdatePayload>).detail;
      if (payload?.state !== "ended") return;
      if (payload.roomId === callIdRef.current) { void clearCall({ notifyServer: false }); return; }
      remotelyEndedCalls.current.add(payload.roomId);
      if (remotelyEndedCalls.current.size > 32) remotelyEndedCalls.current.delete(remotelyEndedCalls.current.values().next().value!);
    };
    window.addEventListener("snezhok:before-logout", beforeLogout);
    window.addEventListener("snezhok:call-updated", callUpdated);
    return () => { window.removeEventListener("snezhok:before-logout", beforeLogout); window.removeEventListener("snezhok:call-updated", callUpdated); };
  }, [clearCall, leave]);

  // Wire global Windows Rust Push-to-Talk & Tray/Hotkey Mute/Deafen actions.
  useEffect(() => {
    if (!desktop.isDesktop()) return;
    let unlistenPtt: (() => void) | undefined;
    let unlistenAudio: (() => void) | undefined;
    void desktop.onPttState((active) => {
      const activeRoom = roomRef.current;
      if (!activeRoom || !voice?.pushToTalk) return;
      void enableMicWithProfile(activeRoom, active).then(() => { if (roomRef.current === activeRoom) updateParticipants(activeRoom); }).catch(() => undefined);
    }).then((u) => { unlistenPtt = u; });
    void desktop.onAudioAction((action) => {
      if (action === "toggle-mute") void toggleMute();
      else if (action === "toggle-deafen") void toggleDeafen();
    }).then((u) => { unlistenAudio = u; });
    return () => { unlistenPtt?.(); unlistenAudio?.(); };
  }, [enableMicWithProfile, toggleDeafen, toggleMute, updateParticipants, voice?.pushToTalk]);

  useEffect(() => () => { void leave(); }, [leave]);
  const retry = useCallback(async () => { const prev = lastJoin.current; if (prev) await join(prev.streamId, prev.title, prev.options); }, [join]);

  const value = useMemo<CallContextValue>(() => ({
    room, roomId, canEnd, title, status, connectedAt, error, participants, activeSpeakerIds, muted, deafened,
    cameraEnabled, screenSharing, surfaceOpen, participantVolumes, localMutedIds, join, retry, leave,
    toggleMute, toggleDeafen, toggleCamera, toggleScreenShare, setParticipantVolume, toggleLocalMute, setSurfaceOpen,
  }), [activeSpeakerIds, cameraEnabled, canEnd, connectedAt, deafened, error, join, leave, localMutedIds, muted, participantVolumes, participants, retry, room, roomId, screenSharing, setParticipantVolume, status, surfaceOpen, title, toggleCamera, toggleDeafen, toggleLocalMute, toggleMute, toggleScreenShare]);

  return <CallContext.Provider value={value}>{children}</CallContext.Provider>;
}

export function useCall() {
  const context = useContext(CallContext);
  if (!context) throw new Error("useCall must be used inside CallProvider");
  return context;
}
