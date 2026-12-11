import { useEffect, useRef, useState } from "react";
import type { Message, MessagePreview } from "@snezhok/contracts";
import { api } from "../lib/api.js";
import { useLanguage, useT } from "../lib/i18n.js";
import { matchSticker } from "../lib/stickers.js";
import { useAppState } from "../state/store.js";

export function useMessageLabel() {
  const t = useT();
  const language = useLanguage();
  return (message: Message) => {
    const sticker = matchSticker(message);
    return sticker ? t("Sticker: {label}", { label: sticker.label[language] }) : message.text || t(message.kind);
  };
}

export function MessagePreviewText({ preview, streamKey }: { preview: MessagePreview; streamKey: string }) {
  const t = useT();
  const label = useMessageLabel();
  const candidate = preview.kind === "media" && !preview.text.trim();
  const message = useAppState((state) => candidate
    ? state.messagesByStream[streamKey]?.find((item) => item.id === preview.id) : undefined);
  const hidden = useAppState((state) => Boolean(state.hiddenMessages[preview.id]));
  const verified = useAppState((state) => state.verified && state.online);
  const element = useRef<HTMLSpanElement>(null);
  const [resolved, setResolved] = useState<Message>();
  useEffect(() => {
    if (!candidate || message || hidden || !verified || !element.current) return;
    let active = true;
    const resolve = async () => {
      try {
        const result = await api.messageContext(preview.id);
        if (active) setResolved(result.items.find((item) => item.id === preview.id));
      } catch {
        // History can still be read using the ordinary media preview.
      }
    };
    const observer = typeof IntersectionObserver === "function" ? new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting) {
        observer?.disconnect();
        void resolve();
      }
    }) : null;
    if (observer) observer.observe(element.current); else void resolve();
    return () => { active = false; observer?.disconnect(); };
  }, [candidate, hidden, message, preview.id, verified]);

  const full = message ?? (resolved?.id === preview.id ? resolved : undefined);
  return <span ref={element}>{hidden || full?.deletedAt ? t("Message unavailable.") : full ? label(full) : preview.text || t(preview.kind)}</span>;
}
