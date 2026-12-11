import { describe, expect, it } from "vitest";
import { buildScreenSharePublishOptions } from "./callQuality.js";
import { thumbHashToDataUrl, thumbHashToRgba } from "./thumbHash.js";

describe("AAA web upgrades", () => {
  it("builds uncapped 1080p60 and 1440p60 screen share publish options", () => {
    const hd60 = buildScreenSharePublishOptions({ width: 1920, height: 1080, frameRate: 60, contentHint: "motion", audio: true });
    expect(hd60.screenShareEncoding?.maxFramerate).toBe(60);
    expect(hd60.screenShareEncoding?.maxBitrate).toBeGreaterThanOrEqual(4_500_000);
    expect(hd60.degradationPreference).toBe("maintain-framerate");

    const qhdText = buildScreenSharePublishOptions({ width: 2560, height: 1440, frameRate: 30, contentHint: "text" });
    expect(qhdText.screenShareEncoding?.maxFramerate).toBe(30);
    expect(qhdText.screenShareEncoding?.maxBitrate).toBeGreaterThanOrEqual(5_000_000);
    expect(qhdText.degradationPreference).toBe("maintain-resolution");
  });

  it("decodes valid ThumbHash bytes into RGBA pixels and rejects corrupt input safely", () => {
    const raw = Uint8Array.from(atob("1QcSHQRnh493V4dIh4eXh1h4kJUI"), (c) => c.charCodeAt(0));
    const decoded = thumbHashToRgba(raw);
    expect(decoded.w).toBeGreaterThan(0);
    expect(decoded.h).toBeGreaterThan(0);
    expect(decoded.rgba.length).toBe(decoded.w * decoded.h * 4);
    expect(thumbHashToDataUrl("!!!")).toBeNull();
    expect(thumbHashToDataUrl("")).toBeNull();
  });
});
