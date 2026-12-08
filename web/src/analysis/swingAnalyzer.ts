import type { JointName, JointPoint, PoseFrame, PoseSequence, SwingMetrics } from "../types";

const MIN_CONFIDENCE = 0.3;

interface Point {
  x: number;
  y: number;
}

interface Sample {
  time: number;
  hands: Point;
  frame: PoseFrame;
}

/**
 * 從逐格姿勢找出揮桿階段並計算指標。
 * @param timeScale 真實秒數 = 影片秒數 × timeScale（已放慢的慢動作影片用）
 */
export function analyzeSwing(sequence: PoseSequence, timeScale = 1): SwingMetrics {
  const metrics: SwingMetrics = {
    phases: {},
    validFrameRatio: 0,
    analyzedFrameCount: sequence.frames.length,
    issues: [],
  };
  const ar = sequence.aspectRatio > 0 ? sequence.aspectRatio : 1;

  // 1. 雙手位置（兩腕平均）
  const samples: Sample[] = [];
  for (const frame of sequence.frames) {
    const wrists = [frame.joints.leftWrist, frame.joints.rightWrist].filter(
      (j): j is JointPoint => !!j && j.confidence >= MIN_CONFIDENCE,
    );
    if (wrists.length === 0) continue;
    const x = wrists.reduce((s, w) => s + w.x, 0) / wrists.length;
    const y = wrists.reduce((s, w) => s + w.y, 0) / wrists.length;
    samples.push({ time: frame.time, hands: { x: x * ar, y }, frame });
  }

  if (sequence.frames.length === 0) {
    metrics.issues.push("影片中沒有可分析的畫格。");
    return metrics;
  }
  metrics.validFrameRatio = samples.length / sequence.frames.length;
  if (metrics.validFrameRatio < 0.6) {
    metrics.issues.push(
      `人體偵測不穩定（有效畫格 ${Math.round(metrics.validFrameRatio * 100)}%）。請讓全身與球桿入鏡、光線充足、手機固定後重拍。`,
    );
  }
  if (samples.length < 10) {
    metrics.issues.push("可辨識的畫格太少，無法判斷揮桿階段。");
    return metrics;
  }

  // 2. 平滑手部高度
  const y = movingAverage(samples.map((s) => s.hands.y), 1);
  const n = y.length;
  const head = Math.min(5, n);
  const addressY = median(y.slice(0, head));
  const addressHands = average(samples.slice(0, head).map((s) => s.hands));
  metrics.phases.address = samples[0].time;

  const maxY = Math.max(...y);
  const range = maxY - addressY;
  if (range < 0.08) {
    metrics.issues.push("未偵測到明顯的上桿動作。請確認影片包含完整揮桿，且手部沒有被身體或球桿遮住。");
    return metrics;
  }

  // 3. 手的高度 低 → 高 → 低 → 高：上桿頂點、擊球、收桿
  const high = addressY + 0.6 * range;
  const iUp = y.findIndex((v) => v > high);
  if (iUp < 0) return metrics;
  const iDown = findFrom(y, iUp, (v) => v < high) ?? n;
  const top = argmax(y, iUp, iDown);
  metrics.phases.top = samples[top].time;

  const moveThreshold = Math.max(0.02, 0.08 * range);
  let takeaway = 0;
  for (let i = 0; i < top; i++) {
    if (distance(samples[i].hands, addressHands) > moveThreshold) {
      takeaway = i;
      break;
    }
  }
  metrics.phases.takeaway = samples[takeaway].time;

  if (iDown < n) {
    const iRise = findFrom(y, iDown, (v) => v > high) ?? n;
    const impact = argmin(y, iDown, iRise);
    metrics.phases.impact = samples[impact].time;
    if (iRise < n) metrics.phases.finish = samples[argmax(y, iRise, n)].time;

    const back = (samples[top].time - samples[takeaway].time) * timeScale;
    const down = (samples[impact].time - samples[top].time) * timeScale;
    if (back > 0) metrics.backswingSeconds = back;
    if (down > 0) metrics.downswingSeconds = down;
    if (back > 0 && down > 0) metrics.tempoRatio = back / down;

    // 4. 頭部與骨盆位移（準備 → 擊球）
    const addressFrame = samples[0].frame;
    const impactFrame = samples[impact].frame;
    const torso = torsoVector(addressFrame, ar);
    if (torso) {
      const length = Math.hypot(torso.x, torso.y);
      if (length > 0.01) {
        const a = headPoint(addressFrame, ar);
        const b = headPoint(impactFrame, ar);
        if (a && b) {
          metrics.headShiftX = (b.x - a.x) / length;
          metrics.headShiftY = (b.y - a.y) / length;
        }
        const ra = point(addressFrame, "root", ar);
        const rb = point(impactFrame, "root", ar);
        if (ra && rb) {
          metrics.hipShiftX = (rb.x - ra.x) / length;
          metrics.hipShiftY = (rb.y - ra.y) / length;
        }
      }
    }
    metrics.torsoTiltImpact = torsoTilt(impactFrame, ar);
  } else {
    metrics.issues.push("上桿頂點之後影片就結束了，找不到擊球畫格。請錄到收桿為止。");
  }

  metrics.torsoTiltAddress = torsoTilt(samples[0].frame, ar);
  metrics.torsoTiltTop = torsoTilt(samples[top].frame, ar);

  // 5. 出框檢查
  const topFrame = samples[top].frame;
  const topWrists = [topFrame.joints.leftWrist, topFrame.joints.rightWrist].filter((j): j is JointPoint => !!j);
  if (topWrists.some((w) => w.x < 0.03 || w.x > 0.97 || w.y > 0.97)) {
    metrics.issues.push("上桿頂點時手部接近畫面邊緣，可能出框。請把手機拉遠一點。");
  }
  return metrics;
}

export function torsoTilt(frame: PoseFrame, ar: number): number | undefined {
  const v = torsoVector(frame, ar);
  if (!v || v.y <= 0) return undefined;
  return (Math.atan2(Math.abs(v.x), v.y) * 180) / Math.PI;
}

function torsoVector(frame: PoseFrame, ar: number): Point | undefined {
  const neck = point(frame, "neck", ar);
  const root = point(frame, "root", ar);
  if (!neck || !root) return undefined;
  return { x: neck.x - root.x, y: neck.y - root.y };
}

function headPoint(frame: PoseFrame, ar: number): Point | undefined {
  return point(frame, "nose", ar) ?? point(frame, "neck", ar);
}

function point(frame: PoseFrame, joint: JointName, ar: number): Point | undefined {
  const j = frame.joints[joint];
  if (!j || j.confidence < MIN_CONFIDENCE) return undefined;
  return { x: j.x * ar, y: j.y };
}

export function movingAverage(values: number[], radius: number): number[] {
  if (radius <= 0 || values.length <= 2) return values.slice();
  return values.map((_, i) => {
    const lo = Math.max(0, i - radius);
    const hi = Math.min(values.length - 1, i + radius);
    let sum = 0;
    for (let k = lo; k <= hi; k++) sum += values[k];
    return sum / (hi - lo + 1);
  });
}

export function median(values: number[]): number {
  const s = values.slice().sort((a, b) => a - b);
  if (s.length === 0) return 0;
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function average(points: Point[]): Point {
  const c = Math.max(points.length, 1);
  return {
    x: points.reduce((s, p) => s + p.x, 0) / c,
    y: points.reduce((s, p) => s + p.y, 0) / c,
  };
}

function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function findFrom(values: number[], start: number, predicate: (v: number) => boolean): number | undefined {
  for (let i = start; i < values.length; i++) if (predicate(values[i])) return i;
  return undefined;
}

/** 範圍 [lo, hi) 中最大值的索引；同值取第一個 */
function argmax(v: number[], lo: number, hi: number): number {
  let best = lo;
  for (let i = lo + 1; i < hi; i++) if (v[i] > v[best]) best = i;
  return best;
}

function argmin(v: number[], lo: number, hi: number): number {
  let best = lo;
  for (let i = lo + 1; i < hi; i++) if (v[i] < v[best]) best = i;
  return best;
}
