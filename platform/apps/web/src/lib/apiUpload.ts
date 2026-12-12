import type { Attachment, Id, UploadQuality } from "@snezhok/contracts";
import { getApiBase, getDesktopAccessToken } from "./desktopTransport.js";

export interface UploadInput {
  file: File;
  kind: Attachment["kind"];
  quality: UploadQuality;
  stripLocation: boolean;
  purpose?: "standard" | "voice" | "video-note";
  onProgress?: (progress: number) => void;
  signal?: AbortSignal;
}

interface UploadDeps {
  request: <T>(path: string, init?: RequestInit) => Promise<T>;
  fetchBounded: (url: string, init: RequestInit, timeoutMs: number) => Promise<Response>;
  isHttpStatus: (err: unknown) => number | null;
  timeoutMs: number;
}

export async function uploadChunkedFile(
  { file, kind, quality, stripLocation, purpose = "standard", onProgress, signal }: UploadInput,
  deps: UploadDeps,
): Promise<Attachment> {
  const initialized = await deps.request<{ uploadId: Id; upload: { id: Id; offset: number; chunkBytes: number; expiresAt: number } }>("/uploads/init", {
    method: "POST",
    body: JSON.stringify({ filename: file.name, mimeType: file.type || "application/octet-stream", bytes: file.size, kind, quality, stripLocation, purpose }),
    ...(signal ? { signal } : {}),
  });
  const chunkSize = Math.max(initialized.upload.chunkBytes, 1);

  let offset = 0;
  while (offset < file.size) {
    const end = Math.min(file.size, offset + chunkSize);
    let attempts = 0;
    while (true) {
      try {
        await deps.request<void>(`/uploads/${encodeURIComponent(initialized.uploadId)}/chunk`, {
          method: "PATCH",
          headers: {
            "Content-Type": "application/offset+octet-stream",
            "upload-offset": String(offset),
          },
          body: file.slice(offset, end),
          ...(signal ? { signal } : {}),
        });
        offset = end;
        onProgress?.(Math.round((offset / Math.max(1, file.size)) * 100));
        break;
      } catch (err) {
        if (signal?.aborted) throw err;
        attempts += 1;
        const status = deps.isHttpStatus(err);
        if (status === 409 && attempts <= 3) {
          const token = getDesktopAccessToken();
          const head = await deps.fetchBounded(`${getApiBase()}/uploads/${encodeURIComponent(initialized.uploadId)}`, {
            method: "HEAD",
            credentials: "include",
            ...(token ? { headers: { Authorization: `Bearer ${token}` } } : {}),
            ...(signal ? { signal } : {}),
          }, deps.timeoutMs);
          const serverOffset = Number(head.headers.get("upload-offset"));
          if (head.ok && Number.isSafeInteger(serverOffset) && serverOffset >= 0) {
            offset = Math.min(file.size, serverOffset);
            break;
          }
        }
        if (attempts >= 3 || (status !== null && status >= 400 && status < 500 && status !== 408 && status !== 429)) {
          throw err;
        }
        await new Promise((r) => window.setTimeout(r, 400 * attempts));
      }
    }
  }

  const completed = await deps.request<{ attachment: Attachment }>(`/uploads/${encodeURIComponent(initialized.uploadId)}/complete`, {
    method: "POST",
    body: JSON.stringify({}),
    ...(signal ? { signal } : {}),
  });
  return completed.attachment;
}
