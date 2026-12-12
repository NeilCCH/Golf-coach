import { SIM_FIELDS, type SimField, type SimShot } from "./types";

/**
 * 從模擬器畫面的文字辨識結果（每個字的位置）找出數據。
 * 不同品牌畫面排版不同，所以不寫死座標：先找標籤（Club Speed、Carry…），
 * 再找標籤右邊、下面或上面最近、而且數值合理的數字。
 * 本機辨識（不用 API）會用到；結果一定要讓使用者對照螢幕檢查。
 */

export interface OcrWord {
  text: string;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** 同一行的編號（辨識引擎給的），沒有就用位置推算 */
  line?: number;
}

/** 標籤別名：小寫、去掉空白與標點後比對；長的放前面，避免 spin loft 被當成 spin */
const ALIASES: [SimField, string[]][] = [
  ["clubSpeed", ["clubheadspeed", "clubspeed", "clubspd", "clubhead", "桿頭速度", "桿速"]],
  ["ballSpeed", ["ballspeed", "ballspd", "球速"]],
  ["smash", ["smashfactor", "smash", "efficiency", "擊球效率"]],
  ["aoa", ["angleofattack", "attackangle", "aoa", "入射角"]],
  ["spinLoft", ["spinloft", "後旋夾角"]],
  ["spinAxis", ["spinaxis", "旋轉軸"]],
  ["spin", ["totalspin", "spinrate", "backspin", "spin", "後旋", "轉速"]],
  ["dynamicLoft", ["dynamicloft", "dynloft", "動態桿面角", "動態loft"]],
  ["launchH", ["launchdirection", "horizontallaunch", "launchh", "hla", "direction", "出球方向", "水平角"]],
  ["launchV", ["verticallaunch", "launchangle", "launchv", "vla", "launch", "起飛角", "發射角"]],
  ["clubPath", ["clubpath", "swingpath", "path", "桿頭路徑", "路徑"]],
  ["faceAngle", ["faceangle", "facetotarget", "face", "桿面角", "桿面"]],
  ["height", ["peakheight", "maxheight", "apex", "height", "最高點", "高度"]],
  ["flightTime", ["flighttime", "hangtime", "飛行時間"]],
  ["carry", ["carrydistance", "carry", "飛行距離", "落點距離"]],
  ["roll", ["rolldistance", "roll", "run", "滾動"]],
  ["total", ["totaldistance", "total", "總距離"]],
  ["lateral", ["offline", "lateral", "deviation", "side", "左右偏差", "偏差"]],
];

/** 每個欄位合理的數值範圍，超出的數字不會被配對 */
const RANGE: Record<SimField, [number, number]> = {
  clubSpeed: [30, 160],
  ballSpeed: [30, 220],
  smash: [0.8, 1.6],
  aoa: [-15, 15],
  launchV: [0, 60],
  launchH: [-30, 30],
  spinLoft: [0, 70],
  spin: [300, 15000],
  spinAxis: [-60, 60],
  clubPath: [-20, 20],
  faceAngle: [-20, 20],
  dynamicLoft: [0, 70],
  height: [1, 250],
  flightTime: [0.5, 12],
  carry: [5, 400],
  roll: [-60, 150],
  total: [5, 450],
  lateral: [-150, 150],
};

const DIRECTIONAL = new Set(SIM_FIELDS.filter((f) => f.directional).map((f) => f.key));

/** 這個字可能是標籤的一部分（低信心分數也保留） */
export function isLabelWord(text: string): boolean {
  const k = norm(text);
  return k.length >= 3 && ALIASES.some(([, names]) => names.some((n) => n.includes(k)));
}

const norm = (s: string) => s.toLowerCase().replace(/[\s.:：,_\-()（）]/g, "");

interface Label {
  field: SimField;
  box: Box;
}

interface Num {
  value: number;
  /** 文字上帶的方向：L＝-1、R＝+1 */
  side?: number;
  box: Box;
}

interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

const union = (a: Box, b: Box): Box => ({ x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) });

/** 依位置把字分成行（辨識引擎沒給行號時） */
function groupLines(words: OcrWord[]): OcrWord[][] {
  if (words.every((w) => w.line !== undefined)) {
    const map = new Map<number, OcrWord[]>();
    for (const w of words) map.set(w.line!, [...(map.get(w.line!) ?? []), w]);
    return [...map.values()].map((l) => l.sort((a, b) => a.x0 - b.x0));
  }
  const sorted = words.slice().sort((a, b) => (a.y0 + a.y1) / 2 - (b.y0 + b.y1) / 2);
  const lines: OcrWord[][] = [];
  for (const w of sorted) {
    const cy = (w.y0 + w.y1) / 2;
    const line = lines.find((l) => {
      const ref = l[0];
      return Math.abs((ref.y0 + ref.y1) / 2 - cy) < Math.max(ref.y1 - ref.y0, w.y1 - w.y0) * 0.6;
    });
    if (line) line.push(w);
    else lines.push([w]);
  }
  return lines.map((l) => l.sort((a, b) => a.x0 - b.x0));
}

/** 數字（可帶 L／R、正負號、單位、度數符號）；L／R 也可能是旁邊另一個字 */
const NUM_RE = /^([LR])?([+-]?(?:\d{1,3}(?:,\d{3})+|\d{1,5}(?:[.,]\d{1,2})?))(?:°|º|deg)?([LR])?(?:mph|yds?|yd|rpm|ft|m|s|sec|°)?$/i;

function findNumbers(lines: OcrWord[][]): Num[] {
  const out: Num[] = [];
  for (const line of lines) {
    for (let i = 0; i < line.length; i++) {
      const w = line[i];
      const m = NUM_RE.exec(w.text.replace(/\s/g, ""));
      if (!m) continue;
      // 「3,120」是千分位；「12,5」是小數逗號
      const raw = /,\d{3}$/.test(m[2]) ? m[2].replace(/,/g, "") : m[2].replace(",", ".");
      const value = Number(raw);
      if (!Number.isFinite(value)) continue;
      let sideText = (m[1] ?? m[3])?.toUpperCase();
      let box: Box = w;
      // 方向字母分開辨識成另一個字：「4.8 L」「R 3.1」
      const next = line[i + 1];
      const prev = line[i - 1];
      const gap = (w.y1 - w.y0) * 1.2;
      if (!sideText && next && /^[LR]$/i.test(next.text) && next.x0 - w.x1 < gap) {
        sideText = next.text.toUpperCase();
        box = union(box, next);
      } else if (!sideText && prev && /^[LR]$/i.test(prev.text) && w.x0 - prev.x1 < gap) {
        sideText = prev.text.toUpperCase();
        box = union(box, prev);
      }
      out.push({ value, side: sideText === "L" ? -1 : sideText === "R" ? 1 : undefined, box });
    }
  }
  return out;
}

function findLabels(lines: OcrWord[][]): Label[] {
  const out: Label[] = [];
  for (const line of lines) {
    const used = new Set<number>();
    // 由長到短嘗試連續 1–3 個字組成的標籤
    for (let size = 3; size >= 1; size--) {
      for (let i = 0; i + size <= line.length; i++) {
        if ([...Array(size).keys()].some((k) => used.has(i + k))) continue;
        const words = line.slice(i, i + size);
        const key = norm(words.map((w) => w.text).join(""));
        if (!key || /^\d/.test(key)) continue;
        const hit = ALIASES.find(([, names]) => names.includes(key));
        if (!hit) continue;
        if (out.some((l) => l.field === hit[0])) continue;
        words.forEach((_, k) => used.add(i + k));
        out.push({ field: hit[0], box: words.reduce<Box>((b, w) => union(b, w), words[0]) });
      }
    }
  }
  return out;
}

/** 標籤和數字的距離分數：同一行右邊最好，其次正下方、正上方 */
function score(label: Box, num: Box): number | undefined {
  const h = Math.max(label.y1 - label.y0, 1);
  const lcx = (label.x0 + label.x1) / 2;
  const lcy = (label.y0 + label.y1) / 2;
  const ncx = (num.x0 + num.x1) / 2;
  const ncy = (num.y0 + num.y1) / 2;
  const maxDist = h * 8;
  // 同一行、在右邊
  if (Math.abs(ncy - lcy) < h * 0.8 && num.x0 >= label.x1 - h * 0.3) {
    const dx = num.x0 - label.x1;
    return dx < maxDist * 2 ? dx : undefined;
  }
  const overlap = Math.min(label.x1, num.x1) - Math.max(label.x0, num.x0);
  const sameColumn = overlap > 0 || Math.abs(ncx - lcx) < Math.max(label.x1 - label.x0, num.x1 - num.x0) * 0.6;
  if (!sameColumn) return undefined;
  if (ncy > lcy) {
    const dy = num.y0 - label.y1;
    return dy < maxDist ? dy * 1.2 + h * 0.5 : undefined;
  }
  const dy = label.y0 - num.y1;
  return dy < maxDist ? dy * 1.5 + h : undefined;
}

export interface OcrParseResult {
  shot: Omit<SimShot, "id">;
  /** 找到的欄位數 */
  found: number;
}

/** 辨識引擎有時把「136.1」拆成「136.」「1」：同一行、靠很近的數字片段合併 */
function mergeSplitNumbers(line: OcrWord[]): OcrWord[] {
  const out: OcrWord[] = [];
  for (const w of line) {
    const prev = out[out.length - 1];
    const h = w.y1 - w.y0;
    if (prev && w.x0 - prev.x1 < h * 0.4 && (/^\d+[.,]$/.test(prev.text) && /^\d{1,2}\D*$/.test(w.text))) {
      out[out.length - 1] = { ...prev, text: prev.text + w.text, x1: w.x1, y0: Math.min(prev.y0, w.y0), y1: Math.max(prev.y1, w.y1) };
    } else out.push(w);
  }
  return out;
}

/** 合併兩次辨識的結果：位置重疊的同一個字只留一個 */
export function mergeWordSets(a: OcrWord[], b: OcrWord[]): OcrWord[] {
  const iou = (p: OcrWord, q: OcrWord) => {
    const ix = Math.max(0, Math.min(p.x1, q.x1) - Math.max(p.x0, q.x0));
    const iy = Math.max(0, Math.min(p.y1, q.y1) - Math.max(p.y0, q.y0));
    const inter = ix * iy;
    const area = (r: OcrWord) => (r.x1 - r.x0) * (r.y1 - r.y0);
    return inter / (area(p) + area(q) - inter || 1);
  };
  const offset = Math.max(0, ...a.map((w) => w.line ?? 0)) + 1;
  const out = a.slice();
  for (const w of b) {
    if (!out.some((o) => iou(o, w) > 0.3)) out.push({ ...w, line: w.line === undefined ? undefined : w.line + offset });
  }
  return out;
}

export function parseSimWords(words: OcrWord[]): OcrParseResult {
  const clean = words.filter((w) => w.text.trim());
  const lines = groupLines(clean).map(mergeSplitNumbers);
  const labels = findLabels(lines);
  const nums = findNumbers(lines);

  // 所有可能的配對依分數排序，貪婪地一個標籤配一個數字
  const pairs: { label: Label; num: Num; score: number }[] = [];
  for (const label of labels) {
    const [lo, hi] = RANGE[label.field];
    for (const num of nums) {
      const v = DIRECTIONAL.has(label.field) ? Math.abs(num.value) : num.value;
      if (v < (DIRECTIONAL.has(label.field) ? 0 : lo) || v > hi) continue;
      const s = score(label.box, num.box);
      if (s !== undefined) pairs.push({ label, num, score: s });
    }
  }
  pairs.sort((a, b) => a.score - b.score);
  const shot: Omit<SimShot, "id"> = {};
  const usedNums = new Set<Num>();
  for (const p of pairs) {
    if (shot[p.label.field] !== undefined || usedNums.has(p.num)) continue;
    let v = p.num.value;
    if (DIRECTIONAL.has(p.label.field) && p.num.side !== undefined) v = Math.abs(v) * p.num.side;
    shot[p.label.field] = v;
    usedNums.add(p.num);
  }
  return { shot, found: Object.keys(shot).length };
}
