import { useCallback, useRef, type Dispatch, type SetStateAction } from "react";
import type { Attachment } from "@snezhok/contracts";
import { api } from "../lib/api.js";
import { errorCopy, useT } from "../lib/i18n.js";
import { prepareMedia } from "../lib/media.js";
import type { AttachmentDraft } from "./ComposerAttachments.js";

function hasCompatibleUpload(draft: AttachmentDraft, stripLocation: boolean): Attachment | null {
  if (!draft.uploaded) return null;
  if (draft.uploaded.quality !== draft.quality || draft.uploaded.stripLocation !== stripLocation) return null;
  return draft.uploaded.attachment;
}

export function useAttachmentUpload(setDrafts: Dispatch<SetStateAction<AttachmentDraft[]>>, stripLocation: boolean) {
  const t = useT();
  const upload = useRef<AbortController | null>(null);
  const attempt = useRef(0);

  const updateDraft = useCallback((id: string, patch: Partial<AttachmentDraft>, activeAttempt: number) => {
    if (attempt.current !== activeAttempt) return;
    setDrafts((current) => current.map((draft) => draft.id === id ? { ...draft, ...patch } : draft));
  }, [setDrafts]);

  const uploadDraft = useCallback(async (draft: AttachmentDraft, signal: AbortSignal, activeAttempt: number): Promise<Attachment> => {
    const cached = hasCompatibleUpload(draft, stripLocation);
    if (cached) {
      updateDraft(draft.id, { status: "uploaded", progress: 100, error: null }, activeAttempt);
      return cached;
    }
    updateDraft(draft.id, { status: "processing", progress: 0, error: null, uploaded: null }, activeAttempt);
    try {
      const prepared = await prepareMedia(draft.file, draft.quality);
      signal.throwIfAborted();
      updateDraft(draft.id, { status: "uploading" }, activeAttempt);
      const attachment = await api.upload({
        signal,
        file: prepared,
        kind: draft.kind,
        quality: draft.quality,
        stripLocation,
        onProgress: (progress) => { if (!signal.aborted) updateDraft(draft.id, { progress }, activeAttempt); },
      });
      signal.throwIfAborted();
      updateDraft(draft.id, {
        status: "uploaded",
        progress: 100,
        error: null,
        uploaded: { attachment, quality: draft.quality, stripLocation },
      }, activeAttempt);
      return attachment;
    } catch (error) {
      if (signal.aborted) throw error;
      updateDraft(draft.id, { status: "failed", progress: 0, error: t(errorCopy(error, "Upload failed.")), uploaded: null }, activeAttempt);
      throw error;
    }
  }, [stripLocation, t, updateDraft]);

  const sendFiles = useCallback(async (drafts: AttachmentDraft[]) => {
    const activeAttempt = ++attempt.current;
    const controller = new AbortController();
    upload.current = controller;
    const uploads = await Promise.allSettled(drafts.map((draft) => uploadDraft(draft, controller.signal, activeAttempt)));
    if (controller.signal.aborted || attempt.current !== activeAttempt) return undefined;
    upload.current = null;
    const attachments: Attachment[] = [];
    for (const result of uploads) {
      if (result.status !== "fulfilled") return null;
      attachments.push(result.value);
    }
    return attachments;
  }, [uploadDraft]);

  const retryFile = useCallback(async (draft: AttachmentDraft): Promise<"uploaded" | "failed" | "cancelled"> => {
    const activeAttempt = ++attempt.current;
    const controller = new AbortController();
    upload.current = controller;
    try {
      await uploadDraft(draft, controller.signal, activeAttempt);
      return controller.signal.aborted || attempt.current !== activeAttempt ? "cancelled" : "uploaded";
    } catch {
      return controller.signal.aborted || attempt.current !== activeAttempt ? "cancelled" : "failed";
    } finally {
      if (upload.current === controller) upload.current = null;
    }
  }, [uploadDraft]);

  const uploadRecording = useCallback(async (file: File, kind: "voice" | "video-note"): Promise<Attachment | null> => {
    const activeAttempt = ++attempt.current;
    const controller = new AbortController();
    upload.current?.abort();
    upload.current = controller;
    try {
      const attachment = await api.upload({
        signal: controller.signal,
        file,
        kind: kind === "voice" ? "audio" : "video",
        purpose: kind,
        quality: "original",
        stripLocation: true,
      });
      return controller.signal.aborted || attempt.current !== activeAttempt ? null : attachment;
    } catch (error) {
      if (controller.signal.aborted || attempt.current !== activeAttempt) return null;
      throw error;
    } finally {
      if (upload.current === controller) upload.current = null;
    }
  }, []);

  const cancelFiles = useCallback(() => {
    attempt.current += 1;
    upload.current?.abort();
    upload.current = null;
  }, []);

  return { sendFiles, retryFile, uploadRecording, cancelFiles };
}
