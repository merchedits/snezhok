import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Attachment } from "@snezhok/contracts";
import { LanguageContext } from "../lib/i18n.js";
import { ImageLightbox } from "./ImageLightbox.js";

const sampleImage: Attachment = {
  id: "img-1",
  ownerId: "user-1",
  kind: "image",
  filename: "test-upload-240x180.png",
  mimeType: "image/png",
  bytes: 4096,
  width: 240,
  height: 180,
  durationMs: null,
  quality: "original",
  url: "/api/v1/files/img-1",
  thumbnailUrl: null,
  checksum: "abc",
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("ImageLightbox", () => {
  it("scales zoom relative to displayed 1x image width and closes on Escape after Reset zoom", () => {
    const onClose = vi.fn();
    render(
      <LanguageContext.Provider value="en">
        <ImageLightbox attachment={sampleImage} onClose={onClose} />
      </LanguageContext.Provider>,
    );

    const img = screen.getByAltText("test-upload-240x180.png") as HTMLImageElement;
    vi.spyOn(img, "offsetWidth", "get").mockReturnValue(240);
    fireEvent.load(img);

    const zoomIn = screen.getByRole("button", { name: "Zoom in" });
    fireEvent.click(zoomIn);
    expect(img.style.width).toBe("420px");

    fireEvent.click(zoomIn);
    expect(img.style.width).toBe("600px");

    const reset = screen.getByRole("button", { name: "Reset zoom" });
    reset.focus();
    fireEvent.click(reset);
    expect(img.style.width).toBe("");
    expect(screen.queryByRole("button", { name: "Reset zoom" })).toBeNull();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
