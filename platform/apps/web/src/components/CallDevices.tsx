import { useCallback, useEffect, useState } from "react";
import { useCall } from "../state/CallContext.js";
import { preferredDevice, savePreferredDevice, supportsAudioOutput, type CallDeviceKind } from "../lib/callDevices.js";
import { useT } from "../lib/i18n.js";

const DEVICE_KINDS: { kind: CallDeviceKind; label: string }[] = [
  { kind: "audioinput", label: "Microphone" },
  { kind: "audiooutput", label: "Speaker" },
  { kind: "videoinput", label: "Camera" },
];

export function CallDevices() {
  const { room } = useCall();
  const t = useT();
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [chosen, setChosen] = useState(() => Object.fromEntries(DEVICE_KINDS.map(({ kind }) => [kind, preferredDevice(kind)])));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const outputSupported = supportsAudioOutput();

  const list = useCallback(async (askPermission: boolean) => {
    const { Room: LiveKitRoom } = await import("livekit-client");
    const groups = await Promise.allSettled(DEVICE_KINDS
      .filter(({ kind }) => outputSupported || kind !== "audiooutput")
      .map(({ kind }) => LiveKitRoom.getLocalDevices(kind, askPermission && kind !== "audiooutput")));
    setDevices(groups.flatMap((result) => result.status === "fulfilled" ? result.value : []));
    setError(groups.some((result) => result.status === "rejected"));
  }, [outputSupported]);

  useEffect(() => {
    const refresh = () => { void list(false).catch(() => setError(true)); };
    refresh();
    navigator.mediaDevices?.addEventListener("devicechange", refresh);
    return () => navigator.mediaDevices?.removeEventListener("devicechange", refresh);
  }, [list]);

  const select = async (kind: CallDeviceKind, id: string) => {
    setBusy(true);
    setError(false);
    try {
      if (room && !await room.switchActiveDevice(kind, id)) throw new Error();
      savePreferredDevice(kind, id);
      setChosen((current) => ({ ...current, [kind]: id }));
    } catch { setError(true); }
    finally { setBusy(false); }
  };
  return <div className="call-devices">
    {DEVICE_KINDS.map(({ kind, label }) => {
      const choices = devices.filter((device) => device.kind === kind && device.deviceId && device.deviceId !== "default");
      const current = chosen[kind];
      return <label key={kind}>{t(label)}<select value={choices.some((device) => device.deviceId === current) ? current : "default"}
        disabled={busy || (kind === "audiooutput" && !outputSupported)} onChange={(event) => void select(kind, event.target.value)}>
        <option value="default">{kind === "audiooutput" && !outputSupported ? t("Browser default") : t("System default")}</option>
        {choices.map((device, index) => <option key={device.deviceId} value={device.deviceId}>{device.label || `${t(label)} ${index + 1}`}</option>)}
      </select></label>;
    })}
    {navigator.mediaDevices && <button className="text-button" disabled={busy} onClick={() => {
      setBusy(true);
      void list(true).catch(() => setError(true)).finally(() => setBusy(false));
    }}>{t("Show available devices")}</button>}
    {error && <small role="status">{t("Some devices could not be accessed. Check browser permissions.")}</small>}
  </div>;
}
