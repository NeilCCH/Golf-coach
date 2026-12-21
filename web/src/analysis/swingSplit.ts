import type { JointPoint, PoseFrame } from "../types";

/**
 * 自動剪球：在一段長影片裡找出每一次完整揮桿。
 * 用「雙手相對身體的高度」判斷：準備時雙手靜止在腰部以下 → 舉到肩膀以上（上桿）→ 很快回到低處（下桿擊球）。
 * 收桿時雙手也會舉高，但前面沒有「靜止的準備姿勢」，下降也慢，不會被當成另一次揮桿。
 * 試揮和真的擊球動作一樣，沒辦法分辨，由球友切之前自己取消勾選。
 */

/** 每秒取樣幾格（真實時間）；下桿約 0.3 秒，每秒 8 格還能抓到 */
export const SPLIT_SAMPLES_PER_SECOND = 8;

/** 雙手高度：0＝骨盆，1＝頸部 */
const LOW = 0.15;
const HIGH = 0.65;
/** 準備姿勢至少靜止多久（真實秒） */
const REST_SECONDS = 0.3;
/** 起桿到頂點最多幾秒、頂點到擊球最多幾秒（真實秒） */
const MAX_BACKSWING = 2.5;
const MAX_DOWNSWING = 0.7;
/** 兩次揮桿至少間隔幾秒（真實秒） */
const MIN_GAP = 3;
/** 每一球的片段：擊球前、後各留幾秒（真實秒） */
export const CLIP_BEFORE = 3;
export const CLIP_AFTER = 2;

export interface SwingCandidate {
  /** 以下都是影片秒數 */
  address: number;
  top: number;
  impact: number;
  start: number;
  end: number;
}

const MIN_CONFIDENCE = 0.3;

/** 雙手相對身體的高度；看不到身體時是 undefined */
export function handHeight(frame: PoseFrame): number | undefined {
  const j = frame.joints;
  const ok = (p?: JointPoint): p is JointPoint => !!p && p.confidence >= MIN_CONFIDENCE;
  const wrists = [j.leftWrist, j.rightWrist].filter((w): w is JointPoint => !!w && (w.confidence >= MIN_CONFIDENCE || w.y >= 0.97));
  if (!ok(j.neck) || !ok(j.root) || wrists.length === 0) return undefined;
  const torso = j.neck.y - j.root.y;
  if (torso <= 0.02) return undefined;
  const y = wrists.reduce((s, w) => s + w.y, 0) / wrists.length;
  return (y - j.root.y) / torso;
}

/**
 * 找出每一次揮桿。
 * @param timeScale 真實秒數 = 影片秒數 × timeScale（4 倍慢動作檔是 0.25）
 */
export function findSwings(frames: PoseFrame[], duration: number, timeScale = 1): SwingCandidate[] {
  const scale = timeScale > 0 ? timeScale : 1;
  const video = (real: number) => real / scale;

  // 手看不到時：剛剛在高處就當作還在高處（舉出畫面），否則沿用上一格；開頭看不到就略過
  const times: number[] = [];
  const raw: number[] = [];
  let last: number | undefined;
  for (const f of frames) {
    let h = handHeight(f);
    if (h === undefined) {
      if (last === undefined) continue;
      // 手已經舉過肩膀附近又突然消失：多半是舉出畫面上緣，當作在高處
      h = last >= 0.5 ? Math.max(last, HIGH + 0.1) : last;
    }
    times.push(f.time);
    raw.push(h);
    last = h;
  }
  if (raw.length < 5) return [];
  // 不做平滑：擊球時雙手經過低處往往只有一格，平滑會把它濾掉
  const y = raw;
  const n = y.length;

  const found: SwingCandidate[] = [];
  let i = 0;
  while (i < n) {
    // 1. 往上越過高門檻的那一格
    if (y[i] < HIGH) {
      i++;
      continue;
    }
    const riseAt = i;
    // 2. 高處持續到哪裡
    let peakEnd = i;
    while (peakEnd + 1 < n && y[peakEnd + 1] >= HIGH) peakEnd++;
    // 頂點：高處這段最高的一格
    let top = riseAt;
    for (let k = riseAt; k <= peakEnd; k++) if (y[k] > y[top]) top = k;

    // 3. 往前找準備姿勢：沿著上桿往回走，直到雙手不再往下（起桿前靜止的位置），而且要在低處
    let address = riseAt - 1;
    while (address > 0 && y[address] - y[address - 1] > 0.03) address--;
    if (address >= 0 && y[address] >= LOW) address = -1;
    // 4. 往後找擊球：高處之後第一次回到低處
    let impact = -1;
    for (let k = peakEnd + 1; k < n; k++) {
      if (y[k] < LOW) {
        impact = k;
        break;
      }
    }
    const next = Math.max(peakEnd + 1, i + 1);
    if (address < 0 || impact < 0) {
      i = next;
      continue;
    }
    const backswing = (times[top] - times[address]) * scale;
    const downswing = (times[impact] - times[peakEnd]) * scale;
    const restFrom = times[address] - video(REST_SECONDS);
    let restOk = times[0] <= restFrom + 1e-6;
    let lo = Infinity;
    let hi = -Infinity;
    for (let k = address; k >= 0 && times[k] >= restFrom - 1e-6; k--) {
      lo = Math.min(lo, y[k]);
      hi = Math.max(hi, y[k]);
    }
    restOk = restOk && hi < LOW && hi - lo < 0.2;
    if (restOk && backswing <= MAX_BACKSWING && downswing <= MAX_DOWNSWING) {
      const prev = found[found.length - 1];
      if (!prev || (times[impact] - prev.impact) * scale >= MIN_GAP) {
        found.push({ address: times[address], top: times[top], impact: times[impact], start: 0, end: 0 });
      }
      // 收桿那段一起跳過
      let k = impact;
      while (k < n && (times[k] - times[impact]) * scale < MIN_GAP) k++;
      i = k;
      continue;
    }
    i = next;
  }

  // 5. 每一球的片段：擊球前 3 秒到後 2 秒；和前後一球重疊時從兩次擊球的中間切開
  for (let k = 0; k < found.length; k++) {
    const s = found[k];
    let start = Math.max(0, s.impact - video(CLIP_BEFORE));
    let end = Math.min(duration, s.impact + video(CLIP_AFTER));
    const prev = found[k - 1];
    const nextSwing = found[k + 1];
    if (prev) start = Math.max(start, (prev.impact + s.impact) / 2);
    if (nextSwing) end = Math.min(end, (s.impact + nextSwing.impact) / 2);
    // 至少要包含準備姿勢
    start = Math.min(start, Math.max(0, s.address - video(0.5)));
    if (prev) start = Math.max(start, (prev.impact + s.impact) / 2);
    s.start = round3(start);
    s.end = round3(end);
  }
  return found;
}

const round3 = (v: number) => Math.round(v * 1000) / 1000;

/** 影片長度超過這麼多秒（真實時間）就建議自動剪球 */
export const SPLIT_SUGGEST_SECONDS = 10;
