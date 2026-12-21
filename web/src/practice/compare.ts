import type { EffectiveTempo } from "../analysis/tempo";
import { dayKey } from "../report/daily";
import { classifyBallFlight } from "../sim/diagnose";
import { cameraAngleLabel, playbackSpeedLabel, playbackTimeScale, sourceLabel, type ShotRecord } from "../types";
import type { PracticeBall } from "./fiveBall";

/**
 * 兩球並排：時間一律用「真實秒數、相對於對齊點」表示。
 * 已放慢的影片（例如 4 倍慢動作檔）換算後才能和一般影片同步。
 */
export type AlignPoint = "address" | "top" | "impact" | "manual";

export const ALIGN_LABEL: Record<AlignPoint, string> = {
  address: "準備",
  top: "上桿頂點",
  impact: "擊球",
  manual: "手動",
};

export const ALIGN_POINTS: AlignPoint[] = ["address", "top", "impact", "manual"];

/** 一邊影片的時間設定 */
export interface Side {
  /** 對齊點在影片裡的時間（影片秒數） */
  anchor: number;
  /** 影片長度（影片秒數）；剪出來的球是片段結束的時間 */
  duration: number;
  /** 片段開始的時間（影片秒數）；一般影片是 0 */
  start?: number;
  /** 真實秒數 = 影片秒數 × scale；一般影片是 1，4 倍慢動作檔是 0.25 */
  scale: number;
}

/** 對齊點在這支影片的時間；沒有分析出這個階段就是 undefined */
export function anchorFor(shot: ShotRecord, point: Exclude<AlignPoint, "manual">): number | undefined {
  return shot.metrics?.phases[point];
}

/** 兩支影片都有的對齊點才能選；手動永遠可以 */
export function availablePoints(a: ShotRecord, b: ShotRecord): AlignPoint[] {
  return ALIGN_POINTS.filter((p) => p === "manual" || (anchorFor(a, p) !== undefined && anchorFor(b, p) !== undefined));
}

/** 預設對齊點：先找擊球，再找上桿頂點、準備，都沒有就手動 */
export function defaultPoint(a: ShotRecord, b: ShotRecord): AlignPoint {
  const ok = availablePoints(a, b);
  return (["impact", "top", "address"] as const).find((p) => ok.includes(p)) ?? "manual";
}

/** 這支影片可以播的範圍（影片秒數）：剪出來的球只到片段 */
export function playRange(shot: ShotRecord, duration: number): { start: number; end: number } {
  if (!shot.clip) return { start: 0, end: duration };
  return { start: Math.max(0, shot.clip.start), end: Math.min(duration, shot.clip.end) };
}

export function scaleOf(shot: ShotRecord): number {
  return playbackTimeScale[shot.playbackSpeed] ?? 1;
}

/** 對齊時間 t（真實秒，負值＝對齊點之前）在這支影片的位置 */
export function videoTime(side: Side, t: number): number {
  return side.anchor + t / side.scale;
}

/** 影片目前時間換回對齊時間 */
export function alignedTime(side: Side, videoT: number): number {
  return (videoT - side.anchor) * side.scale;
}

/** 兩支影片都還有畫面的對齊時間範圍 */
export function syncRange(a: Side, b: Side): { min: number; max: number } {
  const min = Math.max(((a.start ?? 0) - a.anchor) * a.scale, ((b.start ?? 0) - b.anchor) * b.scale);
  const max = Math.min((a.duration - a.anchor) * a.scale, (b.duration - b.anchor) * b.scale);
  return { min, max: Math.max(min, max) };
}

export function clampTime(t: number, range: { min: number; max: number }): number {
  return Math.min(range.max, Math.max(range.min, t));
}

/** 用真實速度播放時，每支影片要設的 playbackRate（瀏覽器允許 0.0625–16） */
export function playbackRate(realRate: number, side: Side): number {
  return Math.min(16, Math.max(0.0625, realRate / side.scale));
}

/** 逐格一步的真實秒數：取兩支影片裡比較細的那一支 */
export function frameStep(a: ShotRecord, b: ShotRecord): number {
  const one = (s: ShotRecord) => scaleOf(s) / (s.recordedFrameRate || 30);
  return Math.min(one(a), one(b));
}

/** 「擊球前 0.32 秒」「擊球」「擊球後 0.10 秒」 */
export function timeLabel(t: number, point: AlignPoint): string {
  const name = point === "manual" ? "對齊點" : ALIGN_LABEL[point];
  if (Math.abs(t) < 0.005) return name;
  return `${name}${t < 0 ? "前" : "後"} ${Math.abs(t).toFixed(2)} 秒`;
}

/** 兩球條件不同的地方；比較時要留意 */
export function conditionDiffs(a: ShotRecord, b: ShotRecord): string[] {
  const out: string[] = [];
  const pair = (label: string, x: string, y: string) => {
    if (x !== y) out.push(`${label}：A ${x}、B ${y}`);
  };
  pair("日期", dayKey(a.createdAt), dayKey(b.createdAt));
  pair("球桿", a.setup.club, b.setup.club);
  pair("機位", cameraAngleLabel[a.setup.cameraAngle], cameraAngleLabel[b.setup.cameraAngle]);
  pair("練習目標", a.setup.goal || "未填", b.setup.goal || "未填");
  pair("影片速度", playbackSpeedLabel[a.playbackSpeed], playbackSpeedLabel[b.playbackSpeed]);
  pair("來源", sourceLabel[a.source], sourceLabel[b.source]);
  const fps = (s: ShotRecord) => (s.recordedFrameRate ? `${Math.round(s.recordedFrameRate)} fps` : "未知 fps");
  pair("錄影格數", fps(a), fps(b));
  return out;
}

export interface CompareSide {
  shot: ShotRecord;
  ball: PracticeBall;
  tempo?: EffectiveTempo;
}

export interface CompareRow {
  label: string;
  a: string;
  b: string;
  /** B 和 A 的差；沒有兩邊都有的數字就是空的 */
  diff?: string;
}

const signed = (v: number, digits: number, unit: string) => {
  const r = Number(v.toFixed(digits));
  if (r === 0) return "相同";
  return `${r > 0 ? "+" : ""}${r.toFixed(digits)}${unit}`;
};

/** 數據對照表：每一列都標出 B 比 A 多多少 */
export function compareRows(a: CompareSide, b: CompareSide): CompareRow[] {
  const rows: CompareRow[] = [];
  const num = (label: string, x: number | undefined, y: number | undefined, digits: number, unit: string, fmt?: (v: number) => string) => {
    if (x === undefined && y === undefined) return;
    const show = (v: number | undefined) => (v === undefined ? "—" : fmt ? fmt(v) : `${v.toFixed(digits)}${unit}`);
    rows.push({ label, a: show(x), b: show(y), diff: x !== undefined && y !== undefined ? signed(y - x, digits, unit) : undefined });
  };
  num("上桿", a.tempo?.backswing, b.tempo?.backswing, 2, " 秒");
  num("下桿", a.tempo?.downswing, b.tempo?.downswing, 2, " 秒");
  num("節奏", a.ball.ratio, b.ball.ratio, 1, "", (v) => `${v.toFixed(1)} : 1`);
  const speedLabel = a.ball.speedMeasured && b.ball.speedMeasured ? "桿頭速度" : "桿頭速度（含影片估計）";
  num(speedLabel, a.ball.clubSpeed, b.ball.clubSpeed, 0, " mph");
  num("球速", a.shot.simLink?.ballSpeed, b.shot.simLink?.ballSpeed, 1, " mph");
  num("Carry", a.ball.carry, b.ball.carry, 0, " 碼");
  const dir = (v: number) => `${Math.abs(v).toFixed(1)}° ${v < 0 ? "L" : v > 0 ? "R" : ""}`.trim();
  num("出球方向", a.ball.launchH, b.ball.launchH, 1, "°", dir);
  num("旋轉軸", a.shot.simLink?.spinAxis, b.shot.simLink?.spinAxis, 1, "°", dir);
  const flight = (s: ShotRecord) =>
    s.simLink?.shotType ?? classifyBallFlight(s.simLink?.launchH, s.simLink?.spinAxis, s.setup.handedness);
  const fa = flight(a.shot);
  const fb = flight(b.shot);
  if (fa || fb) rows.push({ label: "球路", a: fa ?? "—", b: fb ?? "—" });
  return rows;
}
