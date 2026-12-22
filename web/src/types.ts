import type { Tracer } from "./tracer/tracer";
import type { SimShot } from "./sim/types";
export type Handedness = "right" | "left";
export type CameraAngle = "downTheLine" | "faceOn";
export type VideoSource = "camera" | "library";
export type PlaybackSpeed = "realTime" | "slow4x" | "slow8x";

export const handednessLabel: Record<Handedness, string> = { right: "右手", left: "左手" };
export const cameraAngleLabel: Record<CameraAngle, string> = { downTheLine: "後方（沿目標線）", faceOn: "正面" };
export const CAMERA_ANGLES: CameraAngle[] = ["downTheLine", "faceOn"];
export const sourceLabel: Record<VideoSource, string> = { camera: "App 內錄影", library: "相簿匯入" };
export const playbackSpeedLabel: Record<PlaybackSpeed, string> = {
  realTime: "1 倍速（正常）",
  slow4x: "已放慢 4 倍",
  slow8x: "已放慢 8 倍",
};
/** 真實秒數 = 影片秒數 × timeScale */
export const playbackTimeScale: Record<PlaybackSpeed, number> = { realTime: 1, slow4x: 0.25, slow8x: 0.125 };

export const CLUBS = [
  "1 號木", "3 號木", "4 號木", "5 號木", "7 號木", "9 號木",
  "2 號小雞腿", "3 號小雞腿", "4 號小雞腿", "5 號小雞腿", "6 號小雞腿",
  "3 號鐵", "4 號鐵", "5 號鐵", "6 號鐵", "7 號鐵", "8 號鐵", "9 號鐵", "P 桿", "A 桿", "S 桿", "L 桿",
];

/** 選單選項；舊紀錄的球桿名稱（例如「混血桿」）不在清單裡時也保留，避免被換掉 */
export function clubOptions(current?: string): string[] {
  return current && !CLUBS.includes(current) ? [current, ...CLUBS] : CLUBS;
}
export const GOALS = ["出球方向", "擊球距離", "揮桿節奏", "姿勢穩定", "自由練習"];

export interface ShotSetup {
  club: string;
  handedness: Handedness;
  cameraAngle: CameraAngle;
  goal: string;
}

export const defaultSetup: ShotSetup = {
  club: "7 號鐵",
  handedness: "right",
  cameraAngle: "downTheLine",
  goal: "出球方向",
};

// ---- 姿勢資料：x、y 介於 0–1，原點在畫面左下角，y 向上 ----

export type JointName =
  | "nose" | "neck" | "root"
  | "leftShoulder" | "rightShoulder" | "leftElbow" | "rightElbow" | "leftWrist" | "rightWrist"
  | "leftHip" | "rightHip" | "leftKnee" | "rightKnee" | "leftAnkle" | "rightAnkle";

export interface JointPoint {
  x: number;
  y: number;
  confidence: number;
}

export interface PoseFrame {
  /** 影片時間（秒） */
  time: number;
  joints: Partial<Record<JointName, JointPoint>>;
}

export interface PoseSequence {
  frames: PoseFrame[];
  /** 畫面寬 ÷ 高 */
  aspectRatio: number;
}

export interface SwingPhaseTimes {
  address?: number;
  takeaway?: number;
  top?: number;
  impact?: number;
  finish?: number;
}

export interface SwingMetrics {
  /** 影片時間（秒），可直接跳到該畫格 */
  phases: SwingPhaseTimes;
  /** 以下秒數為真實時間 */
  backswingSeconds?: number;
  downswingSeconds?: number;
  tempoRatio?: number;
  /** 軀幹（骨盆中心→頸部）相對垂直線的角度 */
  torsoTiltAddress?: number;
  torsoTiltTop?: number;
  torsoTiltImpact?: number;
  /** 準備到擊球的位移，以準備姿勢軀幹長度為單位；x 正值＝畫面右方，y 正值＝向上 */
  headShiftX?: number;
  headShiftY?: number;
  hipShiftX?: number;
  hipShiftY?: number;
  /** 下桿雙手最高速度：準備姿勢軀幹長度／秒（真實時間） */
  handSpeed?: number;
  /** 頂點到擊球之間的取樣格數，越多手速越準 */
  downswingFrames?: number;
  /** 準備姿勢：兩腳踝寬÷兩肩寬（正面）、雙手離骨盆水平距離÷軀幹長（後方）；用來猜木桿或鐵桿 */
  addressStance?: number;
  addressReach?: number;
  /** 分析方法版本；比 ANALYZER_VERSION 舊就提示重新分析 */
  analyzerVersion?: number;
  validFrameRatio: number;
  analyzedFrameCount: number;
  issues: string[];
}

/** 揮桿分析方法版本：2＝修正手出框、起始畫格的階段判斷並加入手速；3＝起桿點更靈敏；4＝記錄準備站姿（猜球桿） */
export const ANALYZER_VERSION = 4;
/** 上桿／下桿時間判斷最後一次改變的版本；之後的版本節奏秒數相同，可以一起用來校正 */
export const TEMPO_ANALYZER_VERSION = 3;

export function hasCurrentTempo(m: SwingMetrics): boolean {
  return (m.analyzerVersion ?? 1) >= TEMPO_ANALYZER_VERSION;
}

export function hasSwing(m: SwingMetrics): boolean {
  return m.phases.top !== undefined && m.phases.impact !== undefined;
}

export interface CoachFeedback {
  headline: string;
  evidence: string[];
  drill: string;
  retest_metric: string;
  confidence: "high" | "medium" | "low";
  needs_reshoot: boolean;
  reshoot_reason: string;
  data_gaps: string[];
}

/**
 * 影片對應到的模擬器那一球：所有模擬器欄位直接複製一份，場次刪掉也不會遺失。
 * 可以從模擬器場次挑選，也可以手動輸入。
 */
export type SimLink = Omit<SimShot, "id" | "excluded"> & {
  sessionId?: string;
  simShotId?: string;
};

/** 自填設備數據：其他設備量到的上桿／下桿秒數 */
export interface DeviceTempo {
  backswing: number;
  downswing: number;
}

export interface ShotRecord {
  id: string;
  createdAt: number;
  source: VideoSource;
  setup: ShotSetup;
  mimeType: string;
  playbackSpeed: PlaybackSpeed;
  recordedFrameRate?: number;
  metrics?: SwingMetrics;
  /** 這支影片對應的模擬器實測數據，用來校正桿頭速度估計 */
  simLink?: SimLink;
  /** 球路疊圖：擊球點、球路形狀、落點 */
  tracer?: Tracer;
  /** 自填設備數據：手錶或感測器量到的節奏（真實秒數） */
  deviceTempo?: DeviceTempo;
  /** 球友確認過球桿沒記錯（不再提醒「看起來像木桿／鐵桿」） */
  clubChecked?: boolean;
  coach?: CoachFeedback;
  coachedAt?: number;
  /** 從長影片自動剪出來的一球：共用原影片檔，只播放這段時間（影片秒數） */
  clip?: ShotClip;
}

export interface ShotClip {
  /** 影片檔存在哪個代號下（原本那支長影片的紀錄代號） */
  sourceId: string;
  start: number;
  end: number;
}

/** 影片檔的代號：剪出來的球用原影片的 */
export function videoKey(shot: Pick<ShotRecord, "id" | "clip">): string {
  return shot.clip?.sourceId ?? shot.id;
}
