import type { Attachment, Message } from "@snezhok/contracts";
import type { Language } from "./i18n.js";
import wave from "../assets/stickers/wave.png";
import laugh from "../assets/stickers/laugh.png";
import love from "../assets/stickers/love.png";
import surprised from "../assets/stickers/surprised.png";
import sleepy from "../assets/stickers/sleepy.png";
import sad from "../assets/stickers/sad.png";

function sticker<Id extends string>(id: Id, url: string, ru: string, en: string) {
  return { id, url, filename: `snezhok-sticker-${id}.png`, label: { ru, en } satisfies Record<Language, string> };
}

export const stickers = [
  sticker("wave", wave, "Привет", "Hi"),
  sticker("laugh", laugh, "Смешно", "Laughing"),
  sticker("love", love, "Обнимаю", "Hug"),
  sticker("surprised", surprised, "Вот это да", "Surprise"),
  sticker("sleepy", sleepy, "Спокойной ночи", "Goodnight"),
  sticker("sad", sad, "Грустно", "Sad"),
];

export type Sticker = (typeof stickers)[number];

export function matchStickerAttachment(attachment: Pick<Attachment, "kind" | "filename">) {
  return attachment.kind === "image" ? stickers.find(({ filename }) => filename === attachment.filename) : undefined;
}

export function matchSticker(message: Pick<Message, "deletedAt" | "text" | "attachments">) {
  if (message.deletedAt || message.text.trim() || message.attachments.length !== 1) return undefined;
  return matchStickerAttachment(message.attachments[0]!);
}

export async function stickerFile(sticker: Sticker) {
  const response = await fetch(sticker.url);
  if (!response.ok) throw new Error("Sticker artwork could not be loaded");
  return new File([await response.blob()], sticker.filename, { type: "image/png" });
}
