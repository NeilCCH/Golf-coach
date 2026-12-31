import { playbackTimeScale, type ShotRecord } from "../types";
import type { Point } from "./tracer";

/**
 * 自動找球：比對三格畫面（灰階）。
 * 球是一顆小而圓的亮點，準備時和擊球前都在同一個位置，四周是比較暗的地面；
 * 擊球後那個位置變回地面的顏色。鞋子、褲管、地上的亮紋都會被這些條件排除。
 */
export interface GrayFrame {
  width: number;
  height: number;
  /** 每個像素的亮度 0～255，一列接一列 */
  data: Uint8Array | Uint8ClampedArray;
}

export interface BallGuess extends Point {
  score: number;
}

/** 分析用的畫面寬度（像素）：夠看清楚球，又不會太慢 */
export const FIND_WIDTH = 480;
const BRIGHT = 140;

export function findBall(address: GrayFrame, before: GrayFrame, after: GrayFrame, top = 0.4): BallGuess | undefined {
  const { width: W, height: H } = address;
  const A = address.data, F = after.data;
  const lo = new Uint8Array(W * H);
  for (let i = 0; i < lo.length; i++) lo[i] = Math.min(A[i], before.data[i]);

  const seen = new Uint8Array(W * H);
  const stack: number[] = [];
  let best: BallGuess | undefined;
  const minD = W * 0.008, maxD = W * 0.05, maxArea = Math.ceil(maxD * maxD) + 1;
  for (let y = Math.floor(H * top); y < H; y++) {
    for (let x = 0; x < W; x++) {
      const start = y * W + x;
      if (lo[start] < BRIGHT || seen[start]) continue;
      // 把相連的亮點找出來
      const pts: number[] = [];
      stack.push(start);
      seen[start] = 1;
      let tooBig = false;
      while (stack.length) {
        const j = stack.pop()!;
        if (pts.length <= maxArea) pts.push(j);
        else tooBig = true;
        const jx = j % W, jy = (j - jx) / W;
        if (jx > 0) visit(j - 1);
        if (jx < W - 1) visit(j + 1);
        if (jy > 0) visit(j - W);
        if (jy < H - 1) visit(j + W);
      }
      if (tooBig) continue;
      let minX = W, maxX = 0, minY = H, maxY = 0, sx = 0, sy = 0, inner = 0, afterSum = 0;
      for (const p of pts) {
        const px = p % W, py = (p - px) / W;
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
        if (py < minY) minY = py;
        if (py > maxY) maxY = py;
        sx += px;
        sy += py;
        inner += lo[p];
        afterSum += F[p];
      }
      const bw = maxX - minX + 1, bh = maxY - minY + 1, area = pts.length;
      const d = Math.max(bw, bh);
      const fill = area / (bw * bh);
      if (d < minD || d > maxD || bw / bh < 0.6 || bw / bh > 1.7 || fill < 0.5) continue;
      const cx = sx / area, cy = sy / area, r = d / 2;
      // 四周一圈地面
      const ring: number[] = [];
      for (let yy = Math.floor(cy - 2.2 * r) - 1; yy <= Math.ceil(cy + 2.2 * r) + 1; yy++) {
        for (let xx = Math.floor(cx - 2.2 * r) - 1; xx <= Math.ceil(cx + 2.2 * r) + 1; xx++) {
          if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
          const dist = Math.hypot(xx - cx, yy - cy);
          if (dist > r * 1.3 && dist <= r * 2.2) ring.push(A[yy * W + xx]);
        }
      }
      if (!ring.length) continue;
      inner /= area;
      const ringMean = ring.reduce((s, v) => s + v, 0) / ring.length;
      ring.sort((a, b) => a - b);
      const ringHigh = ring[Math.floor(ring.length * 0.9)];
      const contrast = inner - ringMean; // 亮球在暗地面上
      const isolated = inner - ringHigh; // 旁邊沒有連著其他亮的東西
      const back = Math.abs(afterSum / area - ringMean); // 擊球後變回地面
      if (contrast < 30 || isolated < 5 || back > 25) continue;
      const score = contrast * fill * (1 - back / 25);
      if (!best || score > best.score) best = { x: (cx + 0.5) / W, y: (cy + 0.5) / H, score };
    }
  }
  return best;

  function visit(n: number) {
    if (!seen[n] && lo[n] >= BRIGHT) {
      seen[n] = 1;
      stack.push(n);
    }
  }
}

/** 找球要用的三個時間（影片秒數）；沒有擊球時間就不找 */
export function ballFrameTimes(shot: Pick<ShotRecord, "metrics" | "playbackSpeed">, duration: number): [number, number, number] | undefined {
  const phases = shot.metrics?.phases;
  const impact = phases?.impact;
  if (impact === undefined) return undefined;
  const scale = playbackTimeScale[shot.playbackSpeed] || 1;
  const video = (real: number) => real / scale;
  const address = phases?.address ?? Math.max(0, impact - video(1));
  const before = Math.max(0, impact - video(0.1));
  const after = Math.min(Math.max(0, duration - 0.02), impact + video(0.3));
  if (after <= impact) return undefined;
  return [Math.min(address, before), before, after];
}
