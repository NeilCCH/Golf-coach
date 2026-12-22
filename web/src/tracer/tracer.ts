import { playbackTimeScale, type CameraAngle, type Handedness, type ShotRecord, type SimLink } from "../types";
import { isDriver } from "../sim/types";

/**
 * 球路疊圖：從擊球點畫出球飛出去的線。
 * 畫面座標都用 0～1 的比例，x 往右、y 往下（和畫在影片上的方向一致）。
 * 後方拍攝（沿目標線）：畫面左右就是目標的左右，右手、左手打者都一樣。
 * 正面拍攝：球往打者的目標方向橫向飛出，看不出左右曲，只畫高度。
 */
export type TracerCurve = "straight" | "left" | "right";
export type TracerHeight = "low" | "mid" | "high";

export interface Point {
  x: number;
  y: number;
}

export interface Tracer {
  /** 擊球那一格球的位置 */
  ball: Point;
  /** 球友拖拉的落點；沒有就依球路自動算 */
  land?: Point;
  curve: TracerCurve;
  height: TracerHeight;
  /** 有模擬器數據時用實測的出球方向、旋轉軸、最高點來畫 */
  useSim?: boolean;
}

export const CURVE_LABELS: Record<TracerCurve, string> = { straight: "直", left: "左曲", right: "右曲" };
export const HEIGHT_LABELS: Record<TracerHeight, string> = { high: "高", mid: "中", low: "低" };

/** 擊球後花幾秒（真實時間）把線畫完 */
export const TRACE_SECONDS = 1.5;

const APEX: Record<TracerHeight, number> = { low: 0.4, mid: 0.52, high: 0.64 };
const BEND = 0.18;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** 模擬器那一球有沒有可以畫球路的數據 */
export function simHasFlight(sim: SimLink | undefined): boolean {
  return !!sim && (sim.launchH !== undefined || sim.spinAxis !== undefined || sim.height !== undefined || sim.launchV !== undefined);
}

export function defaultTracer(shot: ShotRecord): Tracer {
  return {
    ball: { x: 0.5, y: 0.85 },
    curve: "straight",
    height: "mid",
    useSim: simHasFlight(shot.simLink) || undefined,
  };
}

export interface FlightShape {
  /** 出球方向造成的左右偏移（畫面寬度比例，正＝右） */
  start: number;
  /** 球在空中轉彎的量（畫面寬度比例，正＝往右彎） */
  bend: number;
  /** 最高點在球上方多高（畫面高度比例） */
  apex: number;
}

export function flightShape(tracer: Tracer, sim: SimLink | undefined, club: string): FlightShape {
  let bend = tracer.curve === "left" ? -BEND : tracer.curve === "right" ? BEND : 0;
  // 手選的左曲／右曲畫成常見的 draw／fade：先往反方向出球，再彎回來
  let start = -bend * 0.25;
  let apex = APEX[tracer.height];
  if (tracer.useSim && sim) {
    start = sim.launchH !== undefined ? clamp(sim.launchH * 0.012, -0.2, 0.2) : 0;
    if (sim.spinAxis !== undefined) bend = clamp(sim.spinAxis * 0.007, -0.15, 0.15);
    if (sim.height !== undefined && sim.height > 0) {
      // 最高點 Height 單位是英尺：90 英尺左右算中等
      apex = clamp(0.52 * (sim.height / 90), 0.3, 0.7);
    } else if (sim.launchV !== undefined && sim.launchV > 0) {
      apex = clamp(0.52 * (sim.launchV / (isDriver(club) ? 12 : 18)), 0.3, 0.7);
    }
  }
  return { start, bend, apex };
}

interface Geometry {
  ball: Point;
  land: Point;
  apexY: number;
  bend: number;
  /** 最高點落在整段時間的哪裡（0～1） */
  peakAt: number;
  sideways: boolean;
}

function geometry(tracer: Tracer, view: CameraAngle, handedness: Handedness, shape: FlightShape): Geometry {
  const { ball } = tracer;
  const apexBase = Math.max(0.04, ball.y - shape.apex);
  if (view === "faceOn") {
    // 正面：右手打者面對鏡頭，目標在打者左手邊＝畫面右邊
    const dir = handedness === "right" ? 1 : -1;
    const land = tracer.land ?? { x: clamp(ball.x + dir * 0.75, 0.03, 0.97), y: clamp(ball.y - 0.12, 0.03, 0.97) };
    return { ball, land, apexY: Math.min(apexBase, land.y - 0.03), bend: 0, peakAt: 0.55, sideways: true };
  }
  const autoLand = { x: clamp(ball.x + shape.start + shape.bend, 0.02, 0.98), y: apexBase + (ball.y - apexBase) * 0.22 };
  const land = tracer.land ?? autoLand;
  return { ball, land, apexY: Math.min(apexBase, land.y - 0.03), bend: shape.bend, peakAt: 0.72, sideways: false };
}

/** 落點：球友拖拉的，或依球路自動算的 */
export function landingPoint(tracer: Tracer, view: CameraAngle, handedness: Handedness, shape: FlightShape): Point {
  return geometry(tracer, view, handedness, shape).land;
}

function pointAt(g: Geometry, t: number): Point {
  const { ball, land, apexY, peakAt } = g;
  // 上升時越來越慢、過了最高點越掉越快，最高點前後斜率都是 0
  const y = t < peakAt
    ? ball.y + (apexY - ball.y) * (1 - (1 - t / peakAt) ** 2)
    : apexY + (land.y - apexY) * ((t - peakAt) / (1 - peakAt)) ** 2;
  if (g.sideways) return { x: ball.x + (land.x - ball.x) * t, y };
  // 左右：先沿出球方向直線，再受旋轉影響越彎越多（彎的量和時間平方成正比），終點剛好落在落點
  const dx = land.x - ball.x;
  return { x: ball.x + (dx - g.bend) * t + g.bend * t ** 1.4, y };
}

/** 整條球路線的點 */
export function tracerPoints(tracer: Tracer, shot: Pick<ShotRecord, "setup" | "simLink">, count = 48): Point[] {
  const shape = flightShape(tracer, shot.simLink, shot.setup.club);
  const g = geometry(tracer, shot.setup.cameraAngle, shot.setup.handedness, shape);
  return Array.from({ length: count + 1 }, (_, k) => pointAt(g, k / count));
}

export function tracerLanding(tracer: Tracer, shot: Pick<ShotRecord, "setup" | "simLink">): Point {
  const shape = flightShape(tracer, shot.simLink, shot.setup.club);
  return landingPoint(tracer, shot.setup.cameraAngle, shot.setup.handedness, shape);
}

/**
 * 影片播到這裡時球路線畫到哪（0～1）。擊球前是 0；不知道擊球時間就整條顯示。
 * 球剛飛出去時畫面上跑得快，所以用先快後慢的速度畫。
 */
export function tracerProgress(videoTime: number, shot: Pick<ShotRecord, "metrics" | "playbackSpeed">): number {
  const impact = shot.metrics?.phases.impact;
  if (impact === undefined) return 1;
  const scale = playbackTimeScale[shot.playbackSpeed] ?? 1;
  const p = clamp(((videoTime - impact) * scale) / TRACE_SECONDS, 0, 1);
  return 1 - (1 - p) ** 2;
}

/** 取整條線的前面一段 */
export function partialPath(points: Point[], progress: number): Point[] {
  if (progress <= 0 || points.length < 2) return [];
  if (progress >= 1) return points;
  const pos = progress * (points.length - 1);
  const k = Math.floor(pos);
  const f = pos - k;
  const a = points[k];
  const b = points[k + 1];
  return [...points.slice(0, k + 1), { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f }];
}

/** 影片在元素裡實際顯示的範圍（object-fit: contain 會留黑邊） */
export function contentRect(boxW: number, boxH: number, videoW: number, videoH: number): { x: number; y: number; w: number; h: number } {
  if (!videoW || !videoH || !boxW || !boxH) return { x: 0, y: 0, w: boxW, h: boxH };
  const scale = Math.min(boxW / videoW, boxH / videoH);
  const w = videoW * scale;
  const h = videoH * scale;
  return { x: (boxW - w) / 2, y: (boxH - h) / 2, w, h };
}
