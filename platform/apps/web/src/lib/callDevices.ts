export type CallDeviceKind = "audioinput" | "audiooutput" | "videoinput";

export function supportsAudioOutput() {
  return typeof HTMLMediaElement !== "undefined" && "setSinkId" in HTMLMediaElement.prototype;
}

export function preferredDevice(kind: CallDeviceKind) {
  try { return localStorage.getItem(`snezhok.web.device.${kind}`) ?? "default"; }
  catch { return "default"; }
}

export function savePreferredDevice(kind: CallDeviceKind, id: string) {
  try { localStorage.setItem(`snezhok.web.device.${kind}`, id); }
  catch { /* Device choice remains active in this call if browser storage is unavailable. */ }
}
