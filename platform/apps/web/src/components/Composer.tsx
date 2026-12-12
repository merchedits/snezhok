import { useT } from "../lib/i18n.js";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ChangeEvent, type ClipboardEvent, type KeyboardEvent } from "react";
import { Loader2, Paperclip, Send, Smile, X } from "lucide-react";
import type { MessageKind, UploadQuality } from "@snezhok/contracts";
import { api } from "../lib/api.js";
import { attachmentKind, createObjectUrl } from "../lib/media.js";
import { loadDraft, saveDraft } from "../lib/offlineStore.js";
import { getRealtimeSocket } from "../lib/realtime.js";
import { useApp } from "../state/AppContext.js";
import type { Sticker } from "../lib/stickers.js";
import { ComposerAttachments, type AttachmentDraft } from "./ComposerAttachments.js";
import { ComposerPicker } from "./ComposerPicker.js";
import { useMessageLabel } from "./MessagePreviewText.js";
import { useAttachmentUpload } from "./useAttachmentUpload.js";
import { useDismissPopover } from "./useDismissPopover.js";
import { IconButton } from "./ui.js";
import { RecordControl } from "./Recorder.js";

export function Composer({ droppedFiles }: { droppedFiles?: File[] } = {}) {
  const t = useT();
  const messageLabel = useMessageLabel();
  const app = useApp("verified", "online", "bootstrap", "selection", "editing", "replyingTo", "setEditing", "setReplyingTo", "sendMessage", "editMessage", "announce", "editLatestMessage", "sendSticker");
  const [text, setText] = useState("");
  const [editText, setEditText] = useState("");
  const [drafts, setDrafts] = useState<AttachmentDraft[]>([]);
  const previews = useRef(new Set<string>());
  const [quality, setQuality] = useState<UploadQuality>(app.bootstrap?.settings.defaultUploadQuality || "auto");
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerTab, setPickerTab] = useState<"stickers" | "emoji">("stickers");
  const pickerAnchor = useRef<HTMLDivElement>(null);
  const closePicker = useCallback(() => setPickerOpen(false), []);
  useDismissPopover(pickerAnchor, pickerOpen, closePicker);
  const [sending, setSending] = useState(false);
  const { sendFiles, cancelFiles } = useAttachmentUpload(setDrafts, app.bootstrap?.settings.stripMediaLocation ?? true);
  const fileInput = useRef<HTMLInputElement>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const typingTimer = useRef<number | null>(null);
  const draftKey = useRef<string | null>(null);
  const draftGeneration = useRef(0);
  const draftDirty = useRef(false);
  const draftReady = useRef(false);
  const selection = app.selection;

  useEffect(() => {
    if (app.replyingTo) textarea.current?.focus();
  }, [app.replyingTo]);

  useEffect(() => {
    if (!app.editing) return;
    setEditText(app.editing.text);
    textarea.current?.focus();
  }, [app.editing]);

  useEffect(() => {
    let active = true;
    const generation = ++draftGeneration.current;
    const key = selection ? `${selection.kind}:${selection.id}` : null;
    draftKey.current = key;
    draftDirty.current = false;
    draftReady.current = false;
    setText("");
    setSending(false);
    closePicker();
    if (key) void loadDraft(key).then((value) => {
      if (!active || generation !== draftGeneration.current || draftDirty.current) return;
      setText(value);
      draftReady.current = true;
    }); else draftReady.current = true;
    setDrafts([]);
    return () => {
      active = false;
      draftGeneration.current++;
      cancelFiles();
      previews.current.forEach((url) => URL.revokeObjectURL(url));
      previews.current.clear();
    };
  }, [selection?.id, selection?.kind]);

  useEffect(() => {
    if (!app.editing && draftKey.current && draftReady.current) void saveDraft(draftKey.current, text);
  }, [app.editing, text]);

  useEffect(() => () => {
    if (typingTimer.current) window.clearTimeout(typingTimer.current);
    if (selection) getRealtimeSocket().emit("typing:set", { streamId: selection.id, typing: false });
  }, [selection]);

  const available = app.verified || !app.online;
  const inputValue = app.editing ? editText : text;
  const canSend = !sending && (app.editing
    ? app.verified && app.online && Boolean(editText.trim())
    : available && (!drafts.length || app.online) && Boolean(text.trim() || drafts.length));

  const addFiles = (files: File[]) => {
    if (files.length + drafts.length > 10) {
      app.announce(t("Choose up to 10 files per message."));
      return;
    }
    const next = files.map((file): AttachmentDraft => {
      const kind = attachmentKind(file);
      return { id: crypto.randomUUID(), file, kind, preview: kind === "image" || kind === "video" ? createObjectUrl(file).url : null, quality: kind === "document" ? "original" : quality, progress: 0, status: "ready", error: null };
    });
    next.forEach(({ preview }) => { if (preview) previews.current.add(preview); });
    setDrafts((current) => [...current, ...next]);
  };

  useEffect(() => {
    if (!droppedFiles?.length) return;
    if (sending || app.editing) app.announce(t("Select a file while the composer is ready."));
    else addFiles(droppedFiles);
  }, [droppedFiles]);

  const handlePaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const images = Array.from(event.clipboardData.files).filter((file) => file.type.startsWith("image/"));
    if (!images.length || sending || app.editing) return;
    event.preventDefault();
    addFiles(images);
  };

  const handleFiles = (event: ChangeEvent<HTMLInputElement>) => {
    addFiles(Array.from(event.target.files || []));
    event.target.value = "";
  };

  const removeDraft = (id: string) => {
    const preview = drafts.find((draft) => draft.id === id)?.preview;
    if (preview && previews.current.delete(preview)) URL.revokeObjectURL(preview);
    setDrafts((current) => current.filter((draft) => draft.id !== id));
  };

  const submit = async () => {
    if (!canSend) return;
    if (app.editing) {
      const generation = draftGeneration.current;
      setSending(true);
      try { await app.editMessage(app.editing, editText.trim()); }
      finally { if (generation === draftGeneration.current) setSending(false); }
      return;
    }
    const key = draftKey.current;
    const generation = draftGeneration.current;
    closePicker();
    textarea.current?.focus({ preventScroll: true });
    setSending(true);
    const attachments = drafts.length ? await sendFiles(drafts) : [];
    if (generation !== draftGeneration.current || key !== draftKey.current || attachments === undefined) return;
    if (!attachments) {
      setSending(false);
      app.announce(t("Upload failed. Retry."));
      return;
    }
    const kind: MessageKind = !attachments.length ? "text"
      : attachments.some((item) => ["image", "video"].includes(item.kind)) ? "media" : "file";
    // Release the composer as soon as this send is durable. Network completion
    // must never clear a later draft, change focus, or unlock a different send.
    try {
      await app.sendMessage({ text: text.trim(), kind, attachments }, () => {
        if (generation !== draftGeneration.current) return;
        previews.current.forEach((url) => URL.revokeObjectURL(url));
        previews.current.clear();
        setDrafts([]);
        setText("");
        setSending(false);
        closePicker();
        if (key) void saveDraft(key, "");
        if (selection && typingTimer.current) {
          window.clearTimeout(typingTimer.current);
          getRealtimeSocket().emit("typing:set", { streamId: selection.id, typing: false });
        }
      });
    } catch {
      if (generation === draftGeneration.current) {
        setSending(false);
        app.announce(t("Could not send. Your draft is still here."));
      }
    }
  };

  const onText = (value: string) => {
    if (app.editing) {
      setEditText(value);
      return;
    }
    draftDirty.current = true;
    draftReady.current = true;
    setText(value);
    if (!selection) return;
    const socket = getRealtimeSocket();
    socket.emit("typing:set", { streamId: selection.id, typing: Boolean(value) });
    if (typingTimer.current) window.clearTimeout(typingTimer.current);
    typingTimer.current = window.setTimeout(() => socket.emit("typing:set", { streamId: selection.id, typing: false }), 1800);
  };

  const cancelContext = () => {
    app.setEditing(null);
    app.setReplyingTo(null);
  };

  useEffect(() => {
    const cancel = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || document.querySelector("[aria-modal=true]") ||
        document.querySelector(".pins-drawer, .info-drawer, .navigation-shell.is-open")) return;
      if (app.editing || app.replyingTo) { event.preventDefault(); cancelContext(); }
    };
    window.addEventListener("keydown", cancel);
    return () => window.removeEventListener("keydown", cancel);
  }, [app.editing, app.replyingTo]);

  useLayoutEffect(() => {
    const element = textarea.current;
    if (!element) return;
    if (typeof CSS !== "undefined" && typeof CSS.supports === "function" && CSS.supports("field-sizing", "content")) return;
    element.style.height = "auto";
    element.style.height = `${Math.min(140, Math.max(44, element.scrollHeight + 2))}px`;
  }, [inputValue]);

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "ArrowUp" && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey &&
      !text && !drafts.length && !app.editing && !sending && app.verified && app.editLatestMessage()) {
      event.preventDefault();
    } else if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void submit();
    }
  };

  const chooseSticker = async (sticker: Sticker) => {
    if (sending || !app.online || !app.verified || app.editing) return;
    setSending(true);
    closePicker();
    textarea.current?.focus();
    const generation = draftGeneration.current;
    try { await app.sendSticker(sticker); }
    finally { if (generation === draftGeneration.current) setSending(false); }
  };

  const insertEmoji = (emoji: string) => {
    const input = textarea.current;
    if (!input) return;
    const start = input.selectionStart;
    const end = input.selectionEnd;
    const next = inputValue.slice(0, start) + emoji + inputValue.slice(end);
    if (next.length > input.maxLength) return;
    onText(next);
    closePicker();
    input.focus();
    requestAnimationFrame(() => input.setSelectionRange(start + emoji.length, start + emoji.length));
  };

  const recorded = async (file: File, kind: "voice" | "video-note") => {
    const generation = draftGeneration.current;
    setSending(true);
    try {
      const attachment = await api.upload({ file, kind: kind === "voice" ? "audio" : "video", purpose: kind, quality: "original", stripLocation: true });
      if (generation === draftGeneration.current) await app.sendMessage({ text: "", kind, attachments: [attachment] });
    } catch { app.announce(t("Recording upload failed. Retry.")); }
    finally { if (generation === draftGeneration.current) setSending(false); }
  };

  return (
    <div className="composer">
      <div className="composer-pill">
        {(app.replyingTo || app.editing) && <div className="composer-context">
          <span><strong>{app.editing ? t("Editing message") : t("Replying to {name}", { name: app.replyingTo?.sender.displayName ?? "" })}</strong><small>{app.editing?.text || (app.replyingTo && messageLabel(app.replyingTo))}</small></span>
          <IconButton label={t("Cancel")} onClick={cancelContext}><X /></IconButton>
        </div>}

        <ComposerAttachments
          busy={sending}
          cancel={() => {
            cancelFiles();
            setSending(false);
            setDrafts((current) => current.map((draft) => ({ ...draft, status: "ready", progress: 0, error: null })));
            textarea.current?.focus();
          }}
          drafts={drafts}
          quality={quality}
          onQualityChange={(next) => {
            setQuality(next);
            setDrafts((current) => current.map((draft) => draft.kind === "document" ? draft : { ...draft, quality: next }));
          }}
          onRemove={removeDraft}
        />

        <div className="composer-row">
          <input ref={fileInput} type="file" multiple hidden onChange={handleFiles} />
          <IconButton label={t("Attach files")} className="attach-button" onClick={() => fileInput.current?.click()} disabled={sending || !app.verified || Boolean(app.editing)}><Paperclip /></IconButton>
          <textarea readOnly={sending} ref={textarea} rows={1} value={inputValue} onChange={(event) => onText(event.target.value)} onKeyDown={onKeyDown} onPaste={handlePaste} placeholder={t("Message")} aria-label={t("Write a message")} maxLength={16_000} />
          <div className="emoji-anchor" ref={pickerAnchor}>
            <IconButton label={t("Stickers and emoji")} disabled={sending} className="emoji-button" active={pickerOpen} aria-expanded={pickerOpen} onClick={() => setPickerOpen(!pickerOpen)}><Smile /></IconButton>
            {pickerOpen && (
              <ComposerPicker
                tab={pickerTab}
                onTabChange={setPickerTab}
                online={app.online}
                stickersDisabled={sending || !app.verified || !app.online || Boolean(app.editing)}
                onSticker={(sticker) => void chooseSticker(sticker)}
                onEmoji={insertEmoji}
              />
            )}
          </div>
          {inputValue.trim() || drafts.length > 0 || sending ? <IconButton key="send" label={t("Send message")} className="composer-action send-button" disabled={!canSend} onClick={() => void submit()}>{sending ? <Loader2 className="spin" /> : <Send />}</IconButton> : <RecordControl key="record" disabled={!app.verified || !app.online || Boolean(app.editing)} onRecorded={recorded} onError={app.announce} />}
        </div>
      </div>
    </div>
  );
}
