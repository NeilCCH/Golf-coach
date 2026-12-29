import type { ShotRecord } from "../types";
import { ensureDuration } from "../ui/videoDuration";
import { partialPath, tracerPoints, tracerProgress, type Point, type Tracer } from "./tracer";

/** 影片結束後停在最後一格多久（秒），讓球路線完整呈現 */
export const HOLD_SECONDS = 1;
/** 輸出影片長邊上限（像素） */
const MAX_SIDE = 1280;

/** 依瀏覽器支援度挑輸出格式：IG／Threads 最穩的是 MP4，不支援才用 WebM */
export function pickMime(isSupported: (m: string) => boolean): string | undefined {
  return ["video/mp4;codecs=avc1.42E01E", "video/mp4;codecs=avc1", "video/mp4", "video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"]
    .find((m) => isSupported(m));
}

export function exportSize(w: number, h: number): { w: number; h: number } {
  const scale = Math.min(1, MAX_SIDE / Math.max(w, h));
  // 編碼器要偶數寬高
  const even = (v: number) => Math.max(2, Math.round((v * scale) / 2) * 2);
  return { w: even(w), h: even(h) };
}

/** 在畫布上畫球路線（座標 0～1） */
export function drawTracer(ctx: CanvasRenderingContext2D, points: Point[], ball: Point, progress: number, w: number, h: number) {
  const shown = partialPath(points, progress);
  const unit = Math.max(w, h) / 400;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  if (shown.length > 1) {
    for (const [color, width] of [["rgba(255,255,255,0.55)", 8 * unit], ["#ff3b2f", 3.5 * unit]] as const) {
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.beginPath();
      shown.forEach((p, i) => (i ? ctx.lineTo(p.x * w, p.y * h) : ctx.moveTo(p.x * w, p.y * h)));
      ctx.stroke();
    }
  }
  if (progress > 0) {
    ctx.fillStyle = "#fff";
    ctx.strokeStyle = "#ff3b2f";
    ctx.lineWidth = 2.5 * unit;
    ctx.beginPath();
    ctx.arc(ball.x * w, ball.y * h, 4 * unit, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
}

export interface ExportOptions {
  shot: ShotRecord;
  tracer: Tracer;
  video: Blob;
  onProgress?: (p: number) => void;
  signal?: AbortSignal;
}

/**
 * 匯出帶球路線的影片：在背景播放影片，逐格把畫面和球路線畫到畫布並錄下來。
 * 剪出來的球只匯出那一段。錄影是即時的，所以要花和影片一樣長的時間。
 */
export async function exportTracerVideo({ shot, tracer, video: blob, onProgress, signal }: ExportOptions): Promise<File> {
  const mime = typeof MediaRecorder === "undefined" ? undefined : pickMime((m) => MediaRecorder.isTypeSupported(m));
  const canvas = document.createElement("canvas");
  if (!mime || !canvas.captureStream) throw new Error("這個瀏覽器不支援錄製影片，請改用 Chrome 或 Safari 最新版。");

  const url = URL.createObjectURL(blob);
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  video.src = url;
  // 有些手機瀏覽器不在頁面上的影片不會解碼畫面：放進頁面但看不到
  video.style.cssText = "position:fixed;left:0;top:0;width:2px;height:2px;opacity:0;pointer-events:none";
  document.body.append(video);
  try {
    await new Promise<void>((res, rej) => {
      video.onloadedmetadata = () => res();
      video.onerror = () => rej(new Error("影片讀取失敗"));
    });
    const duration = await ensureDuration(video);
    const start = shot.clip?.start ?? 0;
    const end = Math.min(duration, shot.clip?.end ?? duration);
    const { w, h } = exportSize(video.videoWidth, video.videoHeight);
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d")!;
    const points = tracerPoints(tracer, shot);
    /** 影片停住後，球路線照時間繼續畫完 */
    let held = 0;
    const draw = () => {
      ctx.drawImage(video, 0, 0, w, h);
      drawTracer(ctx, points, tracer.ball, tracerProgress(video.currentTime + held, shot), w, h);
    };

    video.currentTime = start;
    await new Promise((res) => (video.onseeked = res));
    draw();

    const stream = canvas.captureStream(30);
    const recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 8_000_000 });
    const chunks: Blob[] = [];
    recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    const stopped = new Promise((res) => (recorder.onstop = res));
    recorder.start(250);

    let running = true;
    const tick = () => {
      if (!running) return;
      draw();
      onProgress?.(Math.min(1, (video.currentTime - start) / Math.max(0.1, end - start + HOLD_SECONDS)));
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    await video.play();
    await new Promise<void>((res, rej) => {
      const check = () => {
        if (signal?.aborted) return rej(new DOMException("已取消", "AbortError"));
        if (video.ended || video.currentTime >= end) return res();
        setTimeout(check, 30);
      };
      check();
    });
    video.pause();
    // 結尾停住，讓球路線畫完整
    const holdStart = performance.now();
    await new Promise<void>((res) => {
      const hold = () => {
        const t = (performance.now() - holdStart) / 1000;
        held = t;
        onProgress?.(Math.min(1, (end - start + t) / (end - start + HOLD_SECONDS)));
        if (t >= HOLD_SECONDS || signal?.aborted) return res();
        setTimeout(hold, 50);
      };
      hold();
    });
    running = false;
    recorder.stop();
    await stopped;
    if (signal?.aborted) throw new DOMException("已取消", "AbortError");
    const type = mime.split(";")[0];
    const ext = type === "video/mp4" ? "mp4" : "webm";
    const day = new Date(shot.createdAt);
    const name = `球路-${shot.setup.club.replace(/\s+/g, "")}-${day.getMonth() + 1}${String(day.getDate()).padStart(2, "0")}.${ext}`;
    return new File(chunks, name, { type });
  } finally {
    video.pause();
    video.removeAttribute("src");
    video.remove();
    URL.revokeObjectURL(url);
  }
}
