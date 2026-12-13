import { useCallback, useEffect, useRef, useState, type ChangeEvent, type ClipboardEvent } from "react";
import type { UploadQuality } from "@snezhok/contracts";
import { attachmentKind, createObjectUrl } from "../lib/media.js";
import type { AttachmentDraft } from "./ComposerAttachments.js";
import { useAttachmentUpload } from "./useAttachmentUpload.js";

export function useComposerAttachments({
  defaultQuality,
  stripLocation,
  announce,
  tooManyMessage,
}: {
  defaultQuality: UploadQuality;
  stripLocation: boolean;
  announce: (message: string) => void;
  tooManyMessage: string;
}) {
  const [drafts, setDrafts] = useState<AttachmentDraft[]>([]);
  const draftsRef = useRef<AttachmentDraft[]>([]);
  draftsRef.current = drafts;
  const [quality, setQuality] = useState<UploadQuality>(defaultQuality);
  const previews = useRef(new Set<string>());
  const { sendFiles, retryFile, uploadRecording, cancelFiles } = useAttachmentUpload(setDrafts, stripLocation);

  // Invalidate completed uploads when location-stripping preference changes.
  useEffect(() => {
    setDrafts((current) => current.map((draft) => (
      draft.uploaded && draft.uploaded.stripLocation !== stripLocation
        ? { ...draft, status: "ready", progress: 0, error: null, uploaded: null }
        : draft
    )));
  }, [stripLocation]);

  const revokeAllPreviews = useCallback(() => {
    previews.current.forEach((url) => URL.revokeObjectURL(url));
    previews.current.clear();
  }, []);

  const clearDrafts = useCallback(() => {
    revokeAllPreviews();
    setDrafts([]);
  }, [revokeAllPreviews]);

  const addFiles = useCallback((files: File[]) => {
    if (!files.length) return;
    if (files.length + draftsRef.current.length > 10) {
      announce(tooManyMessage);
      return;
    }
    const next = files.map((file): AttachmentDraft => {
      const kind = attachmentKind(file);
      const preview = kind === "image" || kind === "video" ? createObjectUrl(file).url : null;
      if (preview) previews.current.add(preview);
      return {
        id: crypto.randomUUID(),
        file,
        kind,
        preview,
        quality: kind === "document" ? "original" : quality,
        progress: 0,
        status: "ready",
        error: null,
        uploaded: null,
      };
    });
    setDrafts((current) => [...current, ...next]);
  }, [announce, quality, tooManyMessage]);

  const removeDraft = useCallback((id: string) => {
    setDrafts((current) => {
      const found = current.find((draft) => draft.id === id);
      if (found?.preview && previews.current.delete(found.preview)) URL.revokeObjectURL(found.preview);
      return current.filter((draft) => draft.id !== id);
    });
  }, []);

  const changeQuality = useCallback((next: UploadQuality) => {
    setQuality(next);
    setDrafts((current) => current.map((draft) => {
      if (draft.kind === "document") return draft;
      const invalidate = draft.uploaded && draft.uploaded.quality !== next;
      return invalidate
        ? { ...draft, quality: next, status: "ready", progress: 0, error: null, uploaded: null }
        : { ...draft, quality: next };
    }));
  }, []);

  const cancelUpload = useCallback(() => {
    cancelFiles();
    setDrafts((current) => current.map((draft) => (
      draft.status === "uploaded" && draft.uploaded
        ? draft
        : { ...draft, status: "ready", progress: 0, error: null }
    )));
  }, [cancelFiles]);

  const handleFiles = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    addFiles(Array.from(event.target.files || []));
    event.target.value = "";
  }, [addFiles]);

  const handlePaste = useCallback((event: ClipboardEvent<HTMLTextAreaElement>, blocked: boolean) => {
    const images = Array.from(event.clipboardData.files).filter((file) => file.type.startsWith("image/"));
    if (!images.length || blocked) return;
    event.preventDefault();
    addFiles(images);
  }, [addFiles]);

  return {
    drafts,
    quality,
    addFiles,
    removeDraft,
    clearDrafts,
    changeQuality,
    handleFiles,
    handlePaste,
    sendFiles,
    retryFile,
    uploadRecording,
    cancelFiles,
    cancelUpload,
    revokeAllPreviews,
  };
}
