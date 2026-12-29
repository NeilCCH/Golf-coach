import { describe, expect, it } from "vitest";
import { exportSize, pickMime } from "../src/tracer/exportVideo";

describe("tracer video export", () => {
  it("prefers MP4 for IG and Threads, falls back to WebM", () => {
    expect(pickMime((m) => m.startsWith("video/mp4"))).toBe("video/mp4;codecs=avc1.42E01E");
    expect(pickMime((m) => m === "video/webm;codecs=vp9" || m === "video/webm")).toBe("video/webm;codecs=vp9");
    expect(pickMime(() => false)).toBeUndefined();
  });

  it("caps the long side and keeps even sizes", () => {
    expect(exportSize(1080, 1920)).toEqual({ w: 720, h: 1280 });
    expect(exportSize(720, 1280)).toEqual({ w: 720, h: 1280 });
    expect(exportSize(641, 361)).toEqual({ w: 642, h: 362 });
  });
});
