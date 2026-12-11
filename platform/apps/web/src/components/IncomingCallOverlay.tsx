import { useEffect, useRef, useState } from "react";
import { Phone, PhoneOff, Video } from "lucide-react";
import type { CallUpdatePayload, Id } from "@snezhok/contracts";
import { useApp } from "../state/AppContext.js";
import { useCall } from "../state/CallContext.js";
import { answerInvite, declineInvite, incomingCall, INVITE_LIFETIME, type CallInvite } from "../state/incomingCalls.js";
import { desktopNotification, isQuietHours, playChime } from "../lib/notifications.js";
import { Avatar } from "./ui.js";
import { useT } from "../lib/i18n.js";

export function IncomingCallOverlay() {
  const { bootstrap, announce, selectStream } = useApp("bootstrap", "announce", "selectStream");
  const call = useCall();
  const t = useT();
  const [invite, setInvite] = useState<CallInvite | null>(null);
  const [pending, setPending] = useState(false);
  const dismissed = useRef(new Set<Id>());
  const stop = useRef<() => void>(() => undefined);
  const currentData = useRef({ bootstrap, busy: Boolean(call.roomId) });
  currentData.current = { bootstrap, busy: Boolean(call.roomId) };

  useEffect(() => {
    const receive = (event: Event) => {
      const update = (event as CustomEvent<CallUpdatePayload>).detail;
      const { bootstrap, busy } = currentData.current;
      if (!bootstrap || !update || dismissed.current.has(update.roomId)) return;
      setInvite((current) => incomingCall(current, update, bootstrap, busy));
    };
    window.addEventListener("snezhok:call-updated", receive);
    return () => window.removeEventListener("snezhok:call-updated", receive);
  }, []);

  const conversation = bootstrap?.conversations.find((item) => item.id === invite?.streamId);
  const caller = conversation?.participants.find((member) => member.id === invite?.callerId);
  const name = caller?.displayName || invite?.callerName || t("Unknown caller");
  const title = conversation?.title || invite?.title || name;
  const settings = bootstrap?.settings;
  const busy = Boolean(call.roomId);
  const muted = Boolean(conversation?.muted);
  useEffect(() => {
    if (!invite) return;
    if (busy || muted) { setInvite(null); return; }
    const timer = window.setTimeout(() => setInvite(null), Math.min(INVITE_LIFETIME, Math.max(0, invite.startedAt + INVITE_LIFETIME - Date.now())));
    return () => window.clearTimeout(timer);
  }, [busy, invite, muted]);

  useEffect(() => {
    if (!invite || !settings || busy || muted || isQuietHours(settings) || settings.callNotifications === false) return;
    const notification = desktopNotification(`call:${invite.roomId}`, t("Incoming call"), settings.notificationPreviews === false ? undefined : name,
      () => selectStream({ kind: "conversation", id: invite.streamId }));
    const stopSound = settings.notificationSound === false ? undefined : playChime(true);
    stop.current = () => { stopSound?.(); notification?.close(); };
    return stop.current;
  }, [busy, invite, muted, name, selectStream, settings, t]);

  if (!invite || busy || muted) return null;
  const dismiss = () => {
    stop.current();
    dismissed.current.add(invite.roomId);
    if (dismissed.current.size > 32) dismissed.current.delete(dismissed.current.values().next().value!);
    setInvite((current) => current?.roomId === invite.roomId ? null : current);
  };
  const answer = (video: boolean) => {
    dismiss();
    selectStream({ kind: "conversation", id: invite.streamId });
    void answerInvite(invite, title, video, call.join);
  };
  const decline = async () => {
    setPending(true);
    stop.current();
    try { await declineInvite(invite); dismiss(); }
    catch { announce(t("Could not decline the call. Try again.")); }
    finally { setPending(false); }
  };
  return <section className="incoming-call" aria-label={t("Incoming call")} aria-live="polite">
    <Avatar user={caller} name={name} size={52} />
    <div className="incoming-call-copy"><small>{t("Incoming call")}</small><strong>{name}</strong>{title !== name && <span>{title}</span>}</div>
    <div className="incoming-call-actions">
      <button type="button" className="button button-primary" disabled={pending} onClick={() => answer(false)}><Phone />{t("Answer audio")}</button>
      <button type="button" className="button button-secondary" disabled={pending} onClick={() => answer(true)}><Video />{t("Answer video")}</button>
      <button type="button" className="button button-secondary danger-text" disabled={pending} onClick={() => void decline()}><PhoneOff />{t("Decline")}</button>
    </div>
  </section>;
}
