import { ANALYZER_VERSION, type JointName, type JointPoint, type PoseFrame, type PoseSequence, type SwingMetrics } from "../types";

const MIN_CONFIDENCE = 0.3;
/** 手腕高於這個高度（畫面上緣附近或之外）時，即使可信度低也保留 */
const TOP_EDGE = 0.97;
/** 出框的手腕高度上限，避免模型外推出離譜的數字 */
const MAX_HAND_Y = 1.15;
/** 手在這個高度以上突然偵測不到，視為舉出畫面上緣 */
const LOST_AT_TOP = 0.9;
/** 準備到擊球的位移超過這個軀幹長度倍數，視為偵測錯誤 */
const MAX_SHIFT = 1;
/** 軀幹角度超過這個值（幾乎躺平），視為偵測錯誤 */
const MAX_TILT = 70;
/** 放寬擊球判斷時，雙手從高處掉下來的時間上限（真實秒數） */
const FAST_DROP_SECONDS = 0.2;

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
    analyzerVersion: ANALYZER_VERSION,
    issues: [],
  };
  const ar = sequence.aspectRatio > 0 ? sequence.aspectRatio : 1;

  // 1. 雙手位置（兩腕平均）。
  //    手舉到畫面上緣外時，姿勢模型給的可信度很低，但「在畫面上方」這件事本身是對的：
  //    保留這些點並把高度壓在上限內，否則上桿頂點會被當成缺資料，階段判斷整個錯位。
  const samples: Sample[] = [];
  for (const frame of sequence.frames) {
    const wrists = [frame.joints.leftWrist, frame.joints.rightWrist].filter(
      (j): j is JointPoint => !!j && (j.confidence >= MIN_CONFIDENCE || j.y >= TOP_EDGE),
    );
    if (wrists.length === 0) {
      // 手剛才還在畫面頂端、這格整個消失：多半是舉出畫面外，當作仍在高處
      const last = samples[samples.length - 1];
      if (last && last.hands.y >= LOST_AT_TOP) {
        samples.push({ time: frame.time, hands: { x: last.hands.x, y: Math.max(last.hands.y, TOP_EDGE) }, frame });
      }
      continue;
    }
    const x = wrists.reduce((s, w) => s + w.x, 0) / wrists.length;
    const y = Math.min(MAX_HAND_Y, wrists.reduce((s, w) => s + w.y, 0) / wrists.length);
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

  // 2. 平滑手部高度：先用中位數濾掉單格誤判，再做移動平均
  const y = movingAverage(medianFilter(samples.map((s) => s.hands.y), 2), 1);
  const n = y.length;
  const times = samples.map((s) => s.time);
  /** 真實時間的視窗換成影片時間 */
  const videoSeconds = (real: number) => real / (timeScale > 0 ? timeScale : 1);

  // 先用整段的低點當暫時基準，找出主要那一次揮桿（避開開頭走位、試揮、小幅晃桿）
  const baseline = percentile(y, 0.1);
  const maxY0 = Math.max(...y);
  if (maxY0 - baseline < 0.08) {
    metrics.issues.push("未偵測到明顯的上桿動作。請確認影片包含完整揮桿，且手部沒有被身體或球桿遮住。");
    return metrics;
  }
  const iUp0 = y.findIndex((v) => v > baseline + 0.6 * (maxY0 - baseline));

  // 3. 準備姿勢：從上桿途中往回找，雙手最後一次「靜止」的位置就是起桿點。
  //    影片開頭可能還在走位、站直，不能直接當準備姿勢。
  // 雙手位置先用中位數濾波，起桿的細小動作才不會被雜訊蓋過
  const xs = medianFilter(samples.map((p) => p.hands.x), 2);
  const ys = medianFilter(samples.map((p) => p.hands.y), 2);
  const hands: Point[] = xs.map((x, k) => ({ x, y: ys[k] }));
  const still = stillIndexBefore(hands, times, iUp0, videoSeconds, timeScale);
  const addressIndex = still;
  const restStart = findIndexAtOrAfter(times, times[addressIndex] - videoSeconds(0.15));
  const addressY = median(y.slice(restStart, addressIndex + 1));
  const addressHands = hands[addressIndex];
  metrics.phases.address = samples[addressIndex].time;

  const maxY = Math.max(...y.slice(addressIndex));
  const range = maxY - addressY;
  if (range < 0.08) {
    metrics.issues.push("未偵測到明顯的上桿動作。請確認影片包含完整揮桿，且手部沒有被身體或球桿遮住。");
    return metrics;
  }

  // 4. 擊球：上桿之後，雙手第一次回到準備高度附近（連續兩格），再取附近的最低點
  const high = addressY + 0.6 * range;
  const low = addressY + 0.2 * range;
  const iUp = findFrom(y, addressIndex, (v) => v > high);
  if (iUp === undefined) return metrics;
  let iBack: number | undefined;
  for (let i = iUp + 1; i < n; i++) {
    if (y[i] <= low && (i + 1 >= n || y[i + 1] <= low)) {
      iBack = i;
      break;
    }
  }
  // 後方拍攝時擊球的手常比準備姿勢高一些（手往前、往上），回不到 20% 以內。
  // 放寬到 40%，但必須是下桿那樣很快掉下來（從 60% 掉到 40% 不超過 0.2 秒），才不會把收桿後慢慢放下手當成擊球
  if (iBack === undefined) {
    const relaxed = addressY + 0.4 * range;
    let lastHigh = iUp;
    for (let i = iUp + 1; i < n; i++) {
      if (y[i] > high) lastHigh = i;
      else if (y[i] <= relaxed && (times[i] - times[lastHigh]) * (timeScale > 0 ? timeScale : 1) <= FAST_DROP_SECONDS) {
        iBack = i;
        break;
      }
    }
  }

  // 上桿頂點：頂點附近常是一段高原（手出框時更明顯），取高原中間
  const topEnd = iBack ?? n;
  const top = plateauCenter(y, iUp, topEnd, 0.03 * range);
  metrics.phases.top = samples[top].time;

  // 起桿：準備之後，雙手開始離開準備位置的第一格（連續兩格）。門檻很小，慢慢起桿的前段也算進上桿
  const moveThreshold = Math.max(0.01, 0.02 * range);
  let takeaway = addressIndex;
  for (let i = addressIndex + 1; i <= top; i++) {
    if (distance(hands[i], addressHands) > moveThreshold && (i + 1 > top || distance(hands[i + 1], addressHands) > moveThreshold)) {
      takeaway = i - 1;
      break;
    }
  }
  metrics.phases.takeaway = samples[takeaway].time;

  if (iBack !== undefined) {
    const windowEnd = findIndexAtOrAfter(times, times[iBack] + videoSeconds(0.12));
    const impact = argmin(y, iBack, Math.max(iBack + 1, Math.min(n, windowEnd + 1)));
    metrics.phases.impact = samples[impact].time;
    const finishEnd = findIndexAtOrAfter(times, times[impact] + videoSeconds(1.5));
    if (finishEnd > impact + 1) metrics.phases.finish = samples[argmax(y, impact + 1, Math.min(n, finishEnd + 1))].time;

    const back = (samples[top].time - samples[takeaway].time) * timeScale;
    const down = (samples[impact].time - samples[top].time) * timeScale;
    const plausible = back > 0.3 && back < 3 && down > 0.1 && down < 0.8 && down < back;
    if (plausible) {
      metrics.backswingSeconds = back;
      metrics.downswingSeconds = down;
      metrics.tempoRatio = back / down;
      const speed = peakHandSpeed(samples, top, impact, samples[addressIndex].frame, ar, timeScale);
      if (speed) {
        metrics.handSpeed = speed.value;
        metrics.downswingFrames = impact - top;
      }
    } else if (back > 0 && down > 0) {
      const ratio = back / down;
      metrics.issues.push(
        ratio >= 2 && ratio <= 4.5 && down >= 0.6
          ? "算出的揮桿秒數比一般慢很多。如果這是慢動作影片，請在「影片速度」選擇放慢的倍數後重新分析。"
          : "這支影片的上桿頂點或擊球時間點判斷不可靠，節奏秒數先不顯示。常見原因是上桿時手出框或被身體擋住，請讓全身與手部完整入鏡後重拍。",
      );
    }

    // 5. 頭部與骨盆位移（準備 → 擊球）
    const addressFrame = samples[addressIndex].frame;
    const impactFrame = samples[impact].frame;
    const torso = torsoVector(addressFrame, ar);
    if (torso) {
      const length = Math.hypot(torso.x, torso.y);
      if (length > 0.01) {
        const a = headPoint(addressFrame, ar);
        const b = headPoint(impactFrame, ar);
        if (a && b && Math.hypot(b.x - a.x, b.y - a.y) / length <= MAX_SHIFT) {
          metrics.headShiftX = (b.x - a.x) / length;
          metrics.headShiftY = (b.y - a.y) / length;
        }
        const ra = point(addressFrame, "root", ar);
        const rb = point(impactFrame, "root", ar);
        if (ra && rb && Math.hypot(rb.x - ra.x, rb.y - ra.y) / length <= MAX_SHIFT) {
          metrics.hipShiftX = (rb.x - ra.x) / length;
          metrics.hipShiftY = (rb.y - ra.y) / length;
        }
      }
    }
    metrics.torsoTiltImpact = plausibleTilt(torsoTilt(impactFrame, ar));
  } else {
    metrics.issues.push("上桿頂點之後影片就結束了，找不到擊球畫格。請錄到收桿為止。");
  }

  metrics.torsoTiltAddress = plausibleTilt(torsoTilt(samples[addressIndex].frame, ar));
  Object.assign(metrics, addressPosture(samples.slice(Math.max(0, addressIndex - 4), addressIndex + 1).map((s) => s.frame), ar));
  metrics.torsoTiltTop = plausibleTilt(torsoTilt(samples[top].frame, ar));

  // 6. 出框檢查
  const topFrame = samples[top].frame;
  const topWrists = [topFrame.joints.leftWrist, topFrame.joints.rightWrist].filter((j): j is JointPoint => !!j);
  if (samples[top].hands.y >= TOP_EDGE || topWrists.some((w) => w.x < 0.03 || w.x > 0.97 || w.y > TOP_EDGE)) {
    metrics.issues.push("上桿頂點時手部接近或超出畫面邊緣。請把手機拉遠一點，讓舉高的手也在畫面內。");
  }
  return metrics;
}
/**
 * 準備姿勢的站姿：用來猜拿的是木桿還是鐵桿（球桿越長，站得越寬、手離身體越遠）。
 * stance＝兩腳踝寬度÷兩肩寬度（正面才有意義）；reach＝雙手離骨盆的水平距離÷軀幹長（後方才有意義）。
 * 取準備姿勢前幾格的中位數，減少單格抖動。
 */
function addressPosture(frames: PoseFrame[], ar: number): { addressStance?: number; addressReach?: number } {
  const stances: number[] = [];
  const reaches: number[] = [];
  for (const f of frames) {
    const la = point(f, "leftAnkle", ar), ra = point(f, "rightAnkle", ar);
    const ls = point(f, "leftShoulder", ar), rs = point(f, "rightShoulder", ar);
    if (la && ra && ls && rs && Math.abs(ls.x - rs.x) > 0.02) stances.push(Math.abs(la.x - ra.x) / Math.abs(ls.x - rs.x));
    const torso = torsoVector(f, ar);
    const root = point(f, "root", ar);
    const wrists = (["leftWrist", "rightWrist"] as const).map((j) => point(f, j, ar)).filter((p): p is Point => !!p);
    if (torso && root && wrists.length > 0) {
      const len = Math.hypot(torso.x, torso.y);
      const wx = wrists.reduce((a, w) => a + w.x, 0) / wrists.length;
      if (len > 0.01) reaches.push(Math.abs(wx - root.x) / len);
    }
  }
  const out: { addressStance?: number; addressReach?: number } = {};
  if (stances.length >= 2) {
    const v = median(stances);
    if (v > 0.3 && v < 3) out.addressStance = v;
  }
  if (reaches.length >= 2) {
    const v = median(reaches);
    if (v < 2) out.addressReach = v;
  }
  return out;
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

/**
 * 下桿（頂點→擊球）雙手的最高速度，以準備姿勢的軀幹長度為單位、真實時間每秒。
 * 用身體比例當單位，手機拉遠拉近都不影響。
 */
function peakHandSpeed(
  samples: Sample[], top: number, impact: number, addressFrame: PoseFrame, ar: number, timeScale: number,
): { value: number } | undefined {
  const torso = torsoVector(addressFrame, ar);
  if (!torso) return undefined;
  const length = Math.hypot(torso.x, torso.y);
  if (length < 0.01 || impact - top < 3) return undefined;
  const lo = Math.max(0, top - 2);
  const hi = Math.min(samples.length - 1, impact + 2);
  const xs = medianFilter(samples.slice(lo, hi + 1).map((s) => s.hands.x), 1);
  const ys = medianFilter(samples.slice(lo, hi + 1).map((s) => s.hands.y), 1);
  const scale = timeScale > 0 ? timeScale : 1;
  const speeds: number[] = [];
  for (let i = top - lo + 1; i <= impact - lo - 1; i++) {
    const dt = (samples[lo + i + 1].time - samples[lo + i - 1].time) * scale;
    if (dt <= 0) continue;
    speeds.push(Math.hypot(xs[i + 1] - xs[i - 1], ys[i + 1] - ys[i - 1]) / dt);
  }
  // 取第二快的一格：單一格的姿勢偵測跳動常讓最高值偏大
  speeds.sort((a, b) => b - a);
  const best = speeds.length >= 3 ? speeds[1] : speeds[0] ?? 0;
  return best > 0 ? { value: best / length } : undefined;
}

function plausibleTilt(deg: number | undefined): number | undefined {
  return deg !== undefined && deg <= MAX_TILT ? deg : undefined;
}

/**
 * 從 from 往回找雙手「靜止」的最後一格（約 0.2 秒內移動很少）。找不到就回傳第一格。
 * 速度用真實時間計算，慢動作影片也適用。
 */
function stillIndexBefore(hands: Point[], times: number[], from: number, videoSeconds: (s: number) => number, timeScale: number): number {
  const half = videoSeconds(0.1);
  for (let i = Math.max(0, from); i >= 0; i--) {
    const lo = findIndexAtOrAfter(times, times[i] - half);
    const hi = Math.min(hands.length - 1, findIndexAtOrAfter(times, times[i] + half));
    const dt = (times[hi] - times[lo]) * (timeScale > 0 ? timeScale : 1);
    if (hi <= lo || dt <= 0) continue;
    if (distance(hands[hi], hands[lo]) / dt < STILL_SPEED) return i;
  }
  return 0;
}

/** 每秒移動少於畫面高度的這個比例，視為靜止 */
const STILL_SPEED = 0.1;

/** 第一個時間 ≥ t 的索引；都比 t 小就回傳最後一格 */
function findIndexAtOrAfter(times: number[], t: number): number {
  const i = times.findIndex((v) => v >= t);
  return i < 0 ? times.length - 1 : i;
}

/** [lo, hi) 中最高點所在的高原（與最高點相差 tolerance 內的連續區段）的中間 */
function plateauCenter(v: number[], lo: number, hi: number, tolerance: number): number {
  const peak = argmax(v, lo, hi);
  let a = peak;
  let b = peak;
  while (a - 1 >= lo && v[a - 1] >= v[peak] - tolerance) a--;
  while (b + 1 < hi && v[b + 1] >= v[peak] - tolerance) b++;
  return Math.round((a + b) / 2);
}

export function medianFilter(values: number[], radius: number): number[] {
  if (radius <= 0 || values.length <= 2) return values.slice();
  return values.map((_, i) => median(values.slice(Math.max(0, i - radius), Math.min(values.length, i + radius + 1))));
}

function percentile(values: number[], p: number): number {
  const s = values.slice().sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.floor(p * (s.length - 1))))];
}
