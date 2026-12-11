import { useEffect, useRef } from "react";
import { useLanguage, useT } from "../lib/i18n.js";
import { stickers, type Sticker } from "../lib/stickers.js";

const EMOJI = [
  "😀", "😊", "😂", "🤣", "🥰", "😍", "😘", "😎",
  "😉", "🙃", "😇", "🤔", "🤭", "😅", "😮", "😴",
  "🥹", "😢", "😭", "😤", "😡", "🙄", "🤯", "🥳",
  "👍", "👎", "👏", "🙌", "👋", "🤝", "🙏", "✌️",
  "🫶", "👌", "💪", "🤞", "👀", "💬", "💯", "✅",
  "❤️", "💜", "💙", "💚", "🤍", "💔", "💕", "💖",
  "🎉", "🎈", "🎁", "🎂", "✨", "⭐", "🔥", "❄️",
  "🐱", "🐶", "🌸", "🌙", "☀️", "🌈", "☕", "🍕",
];

export function ComposerPicker({
  tab,
  onTabChange,
  online,
  stickersDisabled,
  onSticker,
  onEmoji,
}: {
  tab: "stickers" | "emoji";
  onTabChange: (tab: "stickers" | "emoji") => void;
  online: boolean;
  stickersDisabled: boolean;
  onSticker: (sticker: Sticker) => void;
  onEmoji: (emoji: string) => void;
}) {
  const t = useT();
  const language = useLanguage();
  const tabListRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    tabListRef.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]')?.focus();
  }, [tab]);

  return (
    <div className="emoji-picker" role="dialog" aria-label={t("Stickers and emoji")}>
      <div
        className="segmented-tabs"
        ref={tabListRef}
        role="tablist"
        aria-label={t("Stickers and emoji")}
        onKeyDown={(event) => {
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
          event.preventDefault();
          onTabChange(tab === "stickers" ? "emoji" : "stickers");
        }}
      >
        <button id="stickers-tab" role="tab" aria-controls="picker-panel" tabIndex={tab === "stickers" ? 0 : -1} aria-selected={tab === "stickers"} onClick={() => onTabChange("stickers")}>{t("Stickers")}</button>
        <button id="emoji-tab" role="tab" aria-controls="picker-panel" tabIndex={tab === "emoji" ? 0 : -1} aria-selected={tab === "emoji"} onClick={() => onTabChange("emoji")}>{t("Emoji")}</button>
      </div>
      <div id="picker-panel" role="tabpanel" aria-labelledby={`${tab}-tab`}>
        {tab === "stickers" ? (
          <>
            {!online && <p className="picker-note">{t("Connect to send stickers.")}</p>}
            <div className="sticker-grid">
              {stickers.map((sticker) => (
                <button
                  type="button"
                  className="sticker-choice"
                  key={sticker.id}
                  disabled={stickersDisabled}
                  aria-label={t("Send sticker: {label}", { label: sticker.label[language] })}
                  onClick={() => onSticker(sticker)}
                >
                  <img src={sticker.url} width={72} height={72} alt="" />
                  {sticker.label[language]}
                </button>
              ))}
            </div>
          </>
        ) : (
          <div className="emoji-grid">
            {EMOJI.map((emoji) => <button type="button" key={emoji} onClick={() => onEmoji(emoji)}>{emoji}</button>)}
          </div>
        )}
      </div>
    </div>
  );
}
