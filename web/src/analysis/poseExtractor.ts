import { FilesetResolver, PoseLandmarker, type NormalizedLandmark } from "@mediapipe/tasks-vision";
import type { JointName, JointPoint, PoseFrame, PoseSequence } from "../types";

export const MAX_ANALYZED_SECONDS = 12;

let landmarkerPromise: Promise<PoseLandmarker> | undefined;
/** MediaPipe 的 VIDEO 模式要求時間戳一路遞增，跨影片也一樣 */
let lastTimestamp = 0;

function assetUrl(path: string): string {
  return new URL(path, document.baseURI).href;
}

/** 載入本機打包的姿勢模型；先試 GPU，不支援時改用 CPU。 */
export function loadLandmarker(): Promise<PoseLandmarker> {
  landmarkerPromise ??= (async () => {
    const fileset = await FilesetResolver.forVisionTasks(assetUrl("mediapipe"));
    const make = (delegate: "GPU" | "CPU") =>
      PoseLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: assetUrl("models/pose_landmarker_full.task"), delegate },
        runningMode: "VIDEO",
        numPoses: 1,
        minPoseDetectionConfidence: 0.5,
        minPosePresenceConfidence: 0.5,
        minTrackingConfidence: 0.5,
      });
    try {
      return await make("GPU");
    } catch {
      return await make("CPU");
    }
  })();
  landmarkerPromise.catch(() => {
    landmarkerPromise = undefined;
  });
  return landmarkerPromise;
}

/** 即時取景用：對正在播放的相機畫面做一次姿勢偵測，回傳 MediaPipe 原始座標（原點左上）。 */
export function detectLive(landmarker: PoseLandmarker, video: HTMLVideoElement): NormalizedLandmark[] | undefined {
  if (video.readyState < 2 || video.videoWidth === 0) return undefined;
  lastTimestamp = Math.max(lastTimestamp + 1, Math.round(performance.now()));
  return landmarker.detectForVideo(video, lastTimestamp).landmarks[0];
}

export async function loadVideo(blob: Blob): Promise<{ video: HTMLVideoElement; duration: number; release: () => void }> {
  const url = URL.createObjectURL(blob);
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  video.src = url;
  await waitFor(video, "loadeddata");
  let duration = video.duration;
  if (!Number.isFinite(duration)) {
    // MediaRecorder 錄的檔案有時沒有長度資訊，跳到很後面讓瀏覽器算出來
    video.currentTime = 1e7;
    await waitFor(video, "seeked");
    duration = video.duration;
    if (!Number.isFinite(duration)) duration = video.currentTime;
    video.currentTime = 0;
    await waitFor(video, "seeked");
  }
  return { video, duration, release: () => URL.revokeObjectURL(url) };
}

export async function extractPose(
  blob: Blob,
  options: { samplesPerSecond?: number; onProgress?: (p: number) => void; from?: number; to?: number; maxSeconds?: number } = {},
): Promise<PoseSequence> {
  const samplesPerSecond = options.samplesPerSecond ?? 60;
  const landmarker = await loadLandmarker();
  const { video, duration, release } = await loadVideo(blob);
  try {
    // 剪出來的球只分析片段；自動剪球時會掃整支影片
    const from = Math.max(0, Math.min(options.from ?? 0, duration));
    const end = Math.min(duration, options.to ?? duration, from + (options.maxSeconds ?? MAX_ANALYZED_SECONDS));
    const step = 1 / samplesPerSecond;
    const frames: PoseFrame[] = [];
    for (let t = from; t <= end; t += step) {
      await seek(video, Math.min(t, Math.max(0, duration - 0.001)));
      lastTimestamp = Math.max(lastTimestamp + 1, Math.round(performance.now()));
      const result = landmarker.detectForVideo(video, lastTimestamp);
      const landmarks = result.landmarks[0];
      frames.push({ time: video.currentTime, joints: landmarks ? toJoints(landmarks) : {} });
      options.onProgress?.(end > from ? Math.min(1, (t - from) / (end - from)) : 1);
    }
    const aspectRatio = video.videoHeight > 0 ? video.videoWidth / video.videoHeight : 1;
    return { frames, aspectRatio };
  } finally {
    release();
  }
}

const INDEX: Partial<Record<JointName, number>> = {
  nose: 0,
  leftShoulder: 11, rightShoulder: 12,
  leftElbow: 13, rightElbow: 14,
  leftWrist: 15, rightWrist: 16,
  leftHip: 23, rightHip: 24,
  leftKnee: 25, rightKnee: 26,
  leftAnkle: 27, rightAnkle: 28,
};

/** MediaPipe 原點在左上、y 向下；轉成原點左下、y 向上。頸部＝兩肩中點，骨盆＝兩髖中點。 */
export function toJoints(landmarks: NormalizedLandmark[]): Partial<Record<JointName, JointPoint>> {
  const joints: Partial<Record<JointName, JointPoint>> = {};
  for (const [name, index] of Object.entries(INDEX) as [JointName, number][]) {
    const l = landmarks[index];
    if (l) joints[name] = { x: l.x, y: 1 - l.y, confidence: l.visibility ?? 1 };
  }
  const mid = (a?: JointPoint, b?: JointPoint): JointPoint | undefined =>
    a && b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, confidence: Math.min(a.confidence, b.confidence) } : undefined;
  const neck = mid(joints.leftShoulder, joints.rightShoulder);
  const root = mid(joints.leftHip, joints.rightHip);
  if (neck) joints.neck = neck;
  if (root) joints.root = root;
  return joints;
}

/** 取出指定時間的畫格（JPEG，base64，不含前綴），給 AI 教練用。 */
export async function extractKeyframes(blob: Blob, times: number[], maxDimension = 768): Promise<string[]> {
  const { video, release } = await loadVideo(blob);
  try {
    const scale = Math.min(1, maxDimension / Math.max(video.videoWidth, video.videoHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("無法建立畫布");
    const result: string[] = [];
    for (const t of times) {
      await seek(video, t);
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      result.push(canvas.toDataURL("image/jpeg", 0.75).split(",")[1]);
    }
    return result;
  } finally {
    release();
  }
}

async function seek(video: HTMLVideoElement, time: number): Promise<void> {
  if (Math.abs(video.currentTime - time) < 1e-4 && video.readyState >= 2) return;
  const done = waitFor(video, "seeked");
  video.currentTime = time;
  await done;
}

function waitFor(video: HTMLVideoElement, event: "loadeddata" | "seeked", timeoutMs = 15000): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("讀取影片逾時，請換一支影片或重新錄影。"));
    }, timeoutMs);
    const onEvent = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(new Error("瀏覽器無法讀取這支影片的格式。"));
    };
    const cleanup = () => {
      clearTimeout(timer);
      video.removeEventListener(event, onEvent);
      video.removeEventListener("error", onError);
    };
    video.addEventListener(event, onEvent);
    video.addEventListener("error", onError);
  });
}
