import { useCallback, useEffect, useRef, useState } from "react";
import { Download, RotateCcw, ZoomIn, ZoomOut } from "lucide-react";
import type { Attachment } from "@snezhok/contracts";
import { Dialog, IconButton } from "./ui.js";
import { useT } from "../lib/i18n.js";

const ZOOM_STEPS = [1, 1.75, 2.5] as const;

export function ImageLightbox({ attachment, onClose }: { attachment: Attachment; onClose: () => void }) {
  const t = useT();
  const [zoomIndex, setZoomIndex] = useState(0);
  const [baseWidth, setBaseWidth] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  const imgRef = useRef<HTMLImageElement>(null);
  const scale = ZOOM_STEPS[zoomIndex]!;

  useEffect(() => {
    setZoomIndex(0);
    setBaseWidth(null);
    setFailed(false);
  }, [attachment.id, attachment.url]);

  const measureBaseWidth = useCallback(() => {
    const img = imgRef.current;
    if (!img) return null;
    const width = img.offsetWidth || img.clientWidth || img.naturalWidth;
    if (width > 0) setBaseWidth(width);
    return width > 0 ? width : null;
  }, []);

  const changeZoom = useCallback((updater: (current: number) => number) => {
    setZoomIndex((current) => {
      if (current === 0 && !baseWidth) measureBaseWidth();
      return updater(current);
    });
  }, [baseWidth, measureBaseWidth]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "+" || event.key === "=") changeZoom((i) => Math.min(ZOOM_STEPS.length - 1, i + 1));
      else if (event.key === "-") changeZoom((i) => Math.max(0, i - 1));
      else if (event.key === "0") setZoomIndex(0);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [changeZoom]);

  return (
    <Dialog className="image-lightbox" title={attachment.filename} onClose={onClose}>
      <div className="lightbox-controls">
        {attachment.kind !== "video" && (
          <>
            <IconButton label={t("Zoom out")} disabled={failed || zoomIndex === 0} onClick={() => changeZoom((i) => Math.max(0, i - 1))}><ZoomOut /></IconButton>
            <IconButton label={t("Zoom in")} disabled={failed || zoomIndex === ZOOM_STEPS.length - 1} onClick={() => changeZoom((i) => Math.min(ZOOM_STEPS.length - 1, i + 1))}><ZoomIn /></IconButton>
            {zoomIndex > 0 && <IconButton label={t("Reset zoom")} onClick={() => setZoomIndex(0)}><RotateCcw /></IconButton>}
          </>
        )}
        <a className="icon-button" href={attachment.originalUrl || attachment.url} download={attachment.filename} aria-label={t("Download")}><Download /></a>
      </div>
      <div
        className={`lightbox-image ${zoomIndex > 0 ? "is-zoomed" : ""}`}
        onWheel={(event) => {
          if (attachment.kind === "video") return;
          if (event.deltaY < 0) changeZoom((i) => Math.min(ZOOM_STEPS.length - 1, i + 1));
          else if (event.deltaY > 0) changeZoom((i) => Math.max(0, i - 1));
        }}
      >
        {failed ? <p role="alert">{t("This image could not be loaded.")}</p>
          : attachment.kind === "video"
            ? <video src={attachment.url} poster={attachment.thumbnailUrl || undefined} controls autoPlay playsInline />
            : <img
              ref={imgRef}
              src={attachment.url}
              alt={attachment.filename}
              style={zoomIndex > 0 && baseWidth ? { width: `${Math.round(baseWidth * scale)}px`, height: "auto" } : undefined}
              onLoad={() => { if (zoomIndex === 0) measureBaseWidth(); }}
              onClick={() => changeZoom((i) => (i + 1) % ZOOM_STEPS.length)}
              onError={() => setFailed(true)}
            />}
      </div>
    </Dialog>
  );
}
