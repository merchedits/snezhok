import { useRef, type Dispatch, type SetStateAction } from "react";
import type { Attachment } from "@snezhok/contracts";
import { api } from "../lib/api.js";
import { errorCopy, useT } from "../lib/i18n.js";
import { prepareMedia } from "../lib/media.js";
import type { AttachmentDraft } from "./ComposerAttachments.js";

export function useAttachmentUpload(setDrafts: Dispatch<SetStateAction<AttachmentDraft[]>>, stripLocation: boolean) {
  const t = useT();
  const upload = useRef<AbortController | null>(null);
  const updateDraft = (id: string, patch: Partial<AttachmentDraft>) => {
    setDrafts((current) => current.map((draft) => draft.id === id ? { ...draft, ...patch } : draft));
  };

  const uploadDraft = async (draft: AttachmentDraft, signal: AbortSignal): Promise<Attachment> => {
    updateDraft(draft.id, { status: "processing", progress: 0, error: null });
    try {
      const prepared = await prepareMedia(draft.file, draft.quality);
      signal.throwIfAborted();
      updateDraft(draft.id, { status: "uploading" });
      return await api.upload({ signal, file: prepared, kind: draft.kind, quality: draft.quality, stripLocation, onProgress: (progress) => { if (!signal.aborted) updateDraft(draft.id, { progress }); } });
    } catch (error) {
      if (signal.aborted) throw error;
      updateDraft(draft.id, { status: "failed", error: t(errorCopy(error, "Upload failed.")) });
      throw error;
    }
  };

  const sendFiles = async (drafts: AttachmentDraft[]) => {
    const controller = new AbortController();
    upload.current = controller;
    const uploads = await Promise.allSettled(drafts.map((draft) => uploadDraft(draft, controller.signal)));
    if (controller.signal.aborted) return;
    upload.current = null;
    const attachments = uploads.flatMap((result) => result.status === "fulfilled" ? [result.value] : []);
    if (attachments.length !== drafts.length) {
      return null;
    }
    setDrafts((current) => current.map((draft) => ({ ...draft, status: "ready" })));
    return attachments;
  };
  const cancelFiles = () => {
    upload.current?.abort();
    upload.current = null;
  };
  return { sendFiles, cancelFiles };
}
