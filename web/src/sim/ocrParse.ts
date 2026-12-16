import { SIM_FIELDS, type SimField, type SimShot } from "./types";
import { CLUBS as CLUB_NAMES } from "../types";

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

/** 標籤後面常帶單位（Carry yds、Ball Speed mph），比對前拿掉 */
const UNIT_SUFFIX = /(yds|yd|mph|rpm|ft|sec|deg|°|º|m|s)+$/;

function editDistance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}

/** 找標籤：完全相同最好；辨識常掉字或認錯一兩個字母（「all Speed」「Flight Ti」），容許小誤差 */
export function matchAlias(text: string): SimField | undefined {
  const raw = norm(text);
  if (!raw || /^\d/.test(raw)) return undefined;
  const keys = [...new Set([raw, raw.replace(UNIT_SUFFIX, "")])].filter(Boolean);
  for (const key of keys) {
    const exact = ALIASES.find(([, names]) => names.includes(key));
    if (exact) return exact[0];
  }
  // 中文標籤不做模糊比對
  for (const key of keys) {
    if (!/^[a-z]+$/.test(key) || key.length < 5) continue;
    let best: { field: SimField; d: number } | undefined;
    for (const [field, names] of ALIASES) {
      for (const n of names) {
        if (!/^[a-z]+$/.test(n) || n.length < 5) continue;
        const allowed = n.length >= 9 ? 2 : 1;
        // 前段被截掉一部分也算（「flightti」→ flighttime），至少要 6 個字母
        const d = key.length >= 6 && n.startsWith(key) ? 0.5 : editDistance(key, n);
        if (d <= allowed && (!best || d < best.d)) best = { field, d };
      }
    }
    if (best) return best.field;
  }
  return undefined;
}

const norm = (s: string) => s.toLowerCase().replace(/[\s.:：,_\-()（）]/g, "");

interface Label {
  field: SimField;
  box: Box;
}

interface Num {
  value: number;
  /** 原始文字有沒有小數點 */
  hasDecimal: boolean;
  /** L／R 和數字黏在同一個字裡（「50R」） */
  glued?: boolean;
  /** 「22.21」可能是「22.2 L」：L 被認成 1。只給左右方向欄位用 */
  dirAlt?: number;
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
      const glued = sideText !== undefined;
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
      const dirAlt = !sideText && /^\d+\.\d[1lI|]$/.test(w.text.trim()) ? -Number(w.text.trim().slice(0, -1)) : undefined;
      out.push({ value, hasDecimal: raw.includes("."), glued, dirAlt, side: sideText === "L" ? -1 : sideText === "R" ? 1 : undefined, box });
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
        // 標籤裡不會有數字：含數字的字（數值）不併進標籤
        if (words.some((w) => /\d/.test(w.text))) continue;
        const field = matchAlias(words.map((w) => w.text).join(""));
        if (!field) continue;
        if (out.some((l) => l.field === field)) continue;
        words.forEach((_, k) => used.add(i + k));
        out.push({ field, box: words.reduce<Box>((b, w) => union(b, w), words[0]) });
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
  /** 畫面上顯示的球桿（換成 App 的名稱，例如「1 號木」）；認不出來就沒有 */
  club?: string;
}

/**
 * 從畫面文字找球桿：Driver、3 Wood、3W、4 Hybrid、7 Iron、7i、PW…
 * 只回傳 App 選單裡有的球桿。
 */
export function findClub(texts: string[]): string | undefined {
  const t = texts.map((s) => s.toLowerCase().replace(/[^a-z0-9]/g, "")).filter(Boolean);
  const wedges: Record<string, string> = { pw: "P 桿", gw: "A 桿", aw: "A 桿", uw: "A 桿", sw: "S 桿", lw: "L 桿" };
  const pick = (n: number, kind: string): string | undefined => {
    const name = kind === "wood" ? `${n} 號木` : kind === "hybrid" ? `${n} 號小雞腿` : `${n} 號鐵`;
    return CLUB_NAMES.includes(name) ? name : undefined;
  };
  const kindOf = (w: string) =>
    /^(wood|fw|fairway)$/.test(w) ? "wood" : /^(hybrid|hyb|ut|utility|rescue)$/.test(w) ? "hybrid" : /^(iron|irn)$/.test(w) ? "iron" : undefined;
  for (let i = 0; i < t.length; i++) {
    const w = t[i];
    if (w === "driver" || w === "1w" || w === "dr") return "1 號木";
    if (wedges[w]) return wedges[w];
    if (w === "pitching" || w === "gap" || w === "sand" || w === "lob") {
      if (t[i + 1] === "wedge") return { pitching: "P 桿", gap: "A 桿", sand: "S 桿", lob: "L 桿" }[w];
    }
    // 「7i」「3w」「4h」「7iron」
    const glued = /^([1-9])(w|wood|h|hy|hybrid|ut|i|iron)$/.exec(w);
    if (glued) {
      const k = glued[2][0] === "w" ? "wood" : glued[2][0] === "i" ? "iron" : "hybrid";
      const c = Number(glued[1]) === 1 && k === "wood" ? "1 號木" : pick(Number(glued[1]), k);
      if (c) return c;
    }
    // 「7 Iron」「3 Wood」「4 Hybrid」
    if (/^[1-9]$/.test(w) && t[i + 1]) {
      const k = kindOf(t[i + 1]);
      if (k) {
        const c = Number(w) === 1 && k === "wood" ? "1 號木" : pick(Number(w), k);
        if (c) return c;
      }
    }
  }
  return undefined;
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
  /** w 有多少比例落在 o 裡面（另一次辨識把同一個數字拆成碎片時） */
  const covered = (w: OcrWord, o: OcrWord) => {
    const ix = Math.max(0, Math.min(w.x1, o.x1) - Math.max(w.x0, o.x0));
    const iy = Math.max(0, Math.min(w.y1, o.y1) - Math.max(w.y0, o.y0));
    return (ix * iy) / ((w.x1 - w.x0) * (w.y1 - w.y0) || 1);
  };
  const offset = Math.max(0, ...a.map((w) => w.line ?? 0)) + 1;
  const out = a.slice();
  for (const w of b) {
    if (!out.some((o) => iou(o, w) > 0.3 || covered(w, o) > 0.6)) out.push({ ...w, line: w.line === undefined ? undefined : w.line + offset });
  }
  return out;
}

export function parseSimWords(words: OcrWord[]): OcrParseResult {
  const clean = words.filter((w) => w.text.trim());
  const lines = groupLines(clean).map(mergeSplitNumbers);
  const labels = findLabels(lines);
  const nums = findNumbers(lines);

  // 這個畫面的數字大多有小數點時，左右方向欄位的「50R」多半是「5.0 R」漏了小數點
  const decimals = nums.filter((n) => n.value < 1000);
  const decimalScreen = decimals.length >= 4 && decimals.filter((n) => n.hasDecimal).length / decimals.length >= 0.7;
  if (decimalScreen) {
    for (const n of nums) {
      if (!n.hasDecimal && n.glued && n.side !== undefined && n.value >= 10 && n.value < 1000) n.dirAlt = (n.value / 10) * n.side;
    }
  }

  // 所有可能的配對依分數排序，貪婪地一個標籤配一個數字
  const pairs: { label: Label; num: Num; score: number }[] = [];
  for (const label of labels) {
    const [lo, hi] = RANGE[label.field];
    for (const num of nums) {
      const v = DIRECTIONAL.has(label.field) ? Math.abs(num.dirAlt ?? num.value) : num.value;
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
    if (DIRECTIONAL.has(p.label.field)) {
      if (p.num.dirAlt !== undefined) v = p.num.dirAlt;
      else if (p.num.side !== undefined) v = Math.abs(v) * p.num.side;
    }
    shot[p.label.field] = v;
    usedNums.add(p.num);
  }
  const found = Object.keys(shot).length;
  const club = findClub(lines.flat().map((w) => w.text));
  const shotType = findShotType(lines);
  if (shotType) shot.shotType = shotType;
  return club ? { shot, found, club } : { shot, found };
}

/** 球路文字（Pull Fade、Straight Draw…）；只認常見球路字，避免抓到其他文字 */
function findShotType(lines: OcrWord[][]): string | undefined {
  const dir = ["pull", "push", "straight", "center"];
  const curve = ["fade", "draw", "slice", "hook", "straight"];
  const cap = (s: string) => s[0].toUpperCase() + s.slice(1).toLowerCase();
  let single: string | undefined;
  for (const line of lines) {
    const t = line.map((w) => w.text.toLowerCase().replace(/[^a-z]/g, ""));
    for (let i = 0; i < t.length; i++) {
      if (dir.includes(t[i]) && curve.includes(t[i + 1] ?? "")) return `${cap(t[i])} ${cap(t[i + 1])}`;
      if (!single && ["fade", "draw", "slice", "hook", "pull", "push"].includes(t[i])) single = cap(t[i]);
    }
  }
  return single;
}
