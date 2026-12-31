import { ensureDuration } from "../ui/videoDuration";
import { ballFrameTimes, findBall, FIND_WIDTH, type BallGuess, type GrayFrame } from "./findBall";
import type { ShotRecord } from "../types";

/** 從影片取出指定時間的灰階畫面 */
async function grabGrayFrames(blob: Blob, times: (duration: number) => number[] | undefined): Promise<GrayFrame[] | undefined> {
  const url = URL.createObjectURL(blob);
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  video.src = url;
  try {
    await new Promise<void>((res, rej) => {
      video.onloadeddata = () => res();
      video.onerror = () => rej(new Error("影片讀取失敗"));
    });
    const list = times(await ensureDuration(video));
    if (!list) return undefined;
    const w = FIND_WIDTH;
    const h = Math.max(2, Math.round((video.videoHeight / video.videoWidth) * w));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    const frames: GrayFrame[] = [];
    for (const t of list) {
      await new Promise<void>((res) => {
        video.onseeked = () => res();
        video.currentTime = t;
      });
      ctx.drawImage(video, 0, 0, w, h);
      const rgba = ctx.getImageData(0, 0, w, h).data;
      const data = new Uint8Array(w * h);
      for (let i = 0; i < data.length; i++) data[i] = (rgba[i * 4] * 77 + rgba[i * 4 + 1] * 150 + rgba[i * 4 + 2] * 29) >> 8;
      frames.push({ width: w, height: h, data });
    }
    return frames;
  } finally {
    video.removeAttribute("src");
    URL.revokeObjectURL(url);
  }
}

/** 在影片裡自動找球；找不到（或還沒分析出擊球時間）回傳 undefined */
export async function locateBall(shot: ShotRecord, blob: Blob): Promise<BallGuess | undefined> {
  const frames = await grabGrayFrames(blob, (d) => ballFrameTimes(shot, d));
  if (!frames || frames.length < 3) return undefined;
  return findBall(frames[0], frames[1], frames[2]);
}
