import { FileText, Image, X } from "lucide-react";
import type { Attachment, UploadQuality } from "@snezhok/contracts";
import { useT } from "../lib/i18n.js";
import { formatBytes } from "../lib/media.js";
import { IconButton } from "./ui.js";

export interface AttachmentDraft {
  id: string;
  file: File;
  kind: Attachment["kind"];
  preview: string | null;
  quality: UploadQuality;
  progress: number;
  status: "ready" | "processing" | "uploading" | "failed";
  error: string | null;
}

export function ComposerAttachments({
  drafts,
  quality,
  onQualityChange,
  busy,
  cancel,
  onRemove,
}: {
  drafts: AttachmentDraft[];
  quality: UploadQuality;
  onQualityChange: (next: UploadQuality) => void;
  busy: boolean;
  cancel: () => void;
  onRemove: (id: string) => void;
}) {
  const t = useT();
  if (!drafts.length) return null;
  const qualityOptions: { value: UploadQuality; label: string }[] = [
    { value: "data-saver", label: t("Data saver") },
    { value: "auto", label: t("Auto") },
    { value: "high", label: t("High quality") },
    { value: "original", label: t("Original / file") },
  ];
  return (
    <div className="attachment-tray">
      <div className="attachment-tray-heading">
        <strong>{t(drafts.length === 1 ? "{count} attachment" : "{count} attachments", { count: drafts.length })}</strong>
        {busy && drafts.some((draft) => draft.status === "uploading" || draft.status === "processing")
          ? <button type="button" className="button button-secondary" onClick={cancel}>{t("Cancel upload")}</button>
          : <label>
          {t("Quality")}
          <select disabled={busy} value={quality} onChange={(event) => onQualityChange(event.target.value as UploadQuality)}>
            {qualityOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
        </label>}
      </div>
      <div className="attachment-drafts">
        {drafts.map((draft) => (
          <div className={`attachment-draft is-${draft.status}`} key={draft.id}>
            <div className="draft-preview">
              {draft.preview ? draft.kind === "image" ? <img src={draft.preview} alt="" /> : <video src={draft.preview} /> : draft.kind === "document" ? <FileText /> : <Image />}
            </div>
            <span>
              <strong>{draft.file.name}</strong>
              <small>{formatBytes(draft.file.size)} · {t(draft.quality)}</small>
              {draft.status !== "ready" && <progress max={100} value={draft.progress} />}
              {draft.error && <small className="error-text">{draft.error}</small>}
            </span>
            <IconButton disabled={busy} label={t("Remove attachment")} onClick={() => onRemove(draft.id)}><X /></IconButton>
          </div>
        ))}
      </div>
    </div>
  );
}
