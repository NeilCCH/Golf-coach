import { effectiveTempo } from "../analysis/tempo";
import { dayKey } from "../report/daily";
import type { SimSession } from "../sim/types";
import { estimateSpeed } from "../speed/estimate";
import { hasSwing, type ShotRecord } from "../types";

/** 一組練習＝同一天、同一支球桿的揮桿影片 */
export interface PracticeGroup {
  day: string;
  club: string;
  shots: ShotRecord[];
}

/** 一球用來挑選和統計的數字；沒有的欄位就是沒有，不當成 0 */
export interface PracticeBall {
  shot: ShotRecord;
  /** 節奏比（上桿÷下桿），用自填設備或校正後的節奏 */
  ratio?: number;
  clubSpeed?: number;
  /** true＝模擬器實測；false＝影片估計 */
  speedMeasured?: boolean;
  /** 只用模擬器實測的 Carry；影片換算的距離誤差太大，不拿來挑球 */
  carry?: number;
  /** 模擬器出球方向（度，負＝左） */
  launchH?: number;
}

export type PickMode = "recommend" | "manual" | "random";

export const PICK_MODE_LABEL: Record<PickMode, string> = {
  recommend: "系統推薦",
  manual: "自己選",
  random: "隨機抽",
};

export const MAX_PICK = 5;

export interface PickReason {
  text: string;
  source: "影片觀察" | "模擬器數據" | "影片估計" | "自己挑選" | "隨機";
}

export interface Pick {
  id: string;
  reasons: PickReason[];
}

/** 同一天、同一支桿分成一組，新的在前 */
export function practiceGroups(shots: ShotRecord[]): PracticeGroup[] {
  const map = new Map<string, PracticeGroup>();
  for (const s of shots) {
    const day = dayKey(s.createdAt);
    const key = `${day}|${s.setup.club}`;
    const g = map.get(key) ?? { day, club: s.setup.club, shots: [] };
    g.shots.push(s);
    map.set(key, g);
  }
  const groups = [...map.values()];
  for (const g of groups) g.shots.sort((a, b) => a.createdAt - b.createdAt);
  return groups.sort((a, b) => (a.day === b.day ? 0 : a.day < b.day ? 1 : -1));
}

export function findGroup(shots: ShotRecord[], day: string, club: string): PracticeGroup {
  const list = shots.filter((s) => s.setup.club === club && dayKey(s.createdAt) === day).sort((a, b) => a.createdAt - b.createdAt);
  return { day, club, shots: list };
}

/** 有揮桿分析或模擬器數據的球才能挑；其他球列為「無法分析」 */
export function isUsable(b: PracticeBall): boolean {
  return (b.shot.metrics !== undefined && hasSwing(b.shot.metrics)) || b.clubSpeed !== undefined || b.carry !== undefined || b.launchH !== undefined;
}

/** 算出每球的數字 */
export function practiceBalls(group: PracticeGroup, allShots: ShotRecord[], sims: SimSession[], profileDriverCarry?: string): PracticeBall[] {
  return group.shots.map((shot) => {
    const link = shot.simLink;
    const ball: PracticeBall = { shot };
    const t = shot.metrics && hasSwing(shot.metrics) ? effectiveTempo(shot, allShots) : undefined;
    if (t && Number.isFinite(t.ratio)) ball.ratio = t.ratio;
    if (link?.clubSpeed !== undefined) {
      ball.clubSpeed = link.clubSpeed;
      ball.speedMeasured = true;
    } else {
      const est = estimateSpeed(shot, allShots, sims, profileDriverCarry)?.clubSpeed?.value;
      if (est !== undefined && Number.isFinite(est)) {
        ball.clubSpeed = est;
        ball.speedMeasured = false;
      }
    }
    if (link?.carry !== undefined) ball.carry = link.carry;
    if (link?.launchH !== undefined) ball.launchH = link.launchH;
    return ball;
  });
}

const median = (v: number[]) => {
  const s = [...v].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

interface Picker {
  reason: PickReason;
  /** 分數越小越優先；沒有資料回傳 undefined */
  score: (b: PracticeBall) => number | undefined;
  /** 至少要幾球有資料才有意義 */
  min: number;
  /** 理由要看挑中的是哪一球時用 */
  reasonFor?: (b: PracticeBall) => PickReason;
}

/**
 * 系統推薦：依序挑「最接近目標、表現典型、偏差最明顯」，再補速度和距離，最多五球。
 * 一球符合好幾個理由時合併顯示，不重複佔名額。資料不夠時用最近打的球補滿。
 */
export function recommend(balls: PracticeBall[]): Pick[] {
  const usable = balls.filter(isUsable);
  if (usable.length === 0) return [];
  if (usable.length === 1) return [{ id: usable[0].shot.id, reasons: [{ text: "這組只有這一球可以分析", source: "影片觀察" }] }];

  const count = (f: (b: PracticeBall) => number | undefined) => usable.filter((b) => f(b) !== undefined).length;
  const ratios = usable.map((b) => b.ratio).filter((v): v is number => v !== undefined);
  const carries = usable.map((b) => b.carry).filter((v): v is number => v !== undefined);
  const ratioMid = ratios.length ? median(ratios) : 0;
  const carryMid = carries.length ? median(carries) : 0;
  const hasDir = count((b) => b.launchH) >= 2;
  const hasCarry = carries.length >= 2;

  const target: Picker = hasDir
    ? { reason: { text: "出球方向最正", source: "模擬器數據" }, score: (b) => (b.launchH === undefined ? undefined : Math.abs(b.launchH)), min: 2 }
    : { reason: { text: "節奏最接近 3 : 1", source: "影片觀察" }, score: (b) => (b.ratio === undefined ? undefined : Math.abs(b.ratio - 3)), min: 2 };
  const typical: Picker = hasCarry
    ? { reason: { text: "距離最典型（最接近這組中位數）", source: "模擬器數據" }, score: (b) => (b.carry === undefined ? undefined : Math.abs(b.carry - carryMid)), min: 3 }
    : { reason: { text: "節奏最典型（最接近這組中位數）", source: "影片觀察" }, score: (b) => (b.ratio === undefined ? undefined : Math.abs(b.ratio - ratioMid)), min: 3 };
  const deviation: Picker = hasDir
    ? { reason: { text: "出球方向偏差最明顯", source: "模擬器數據" }, score: (b) => (b.launchH === undefined ? undefined : -Math.abs(b.launchH)), min: 2 }
    : { reason: { text: "節奏和這組差最多", source: "影片觀察" }, score: (b) => (b.ratio === undefined ? undefined : -Math.abs(b.ratio - ratioMid)), min: 3 };
  const fastest: Picker = {
    reason: { text: "桿頭速度最快", source: "影片估計" },
    // 依挑中那一球的速度來源標示
    reasonFor: (b) => ({ text: "桿頭速度最快", source: b.speedMeasured ? "模擬器數據" : "影片估計" }),
    score: (b) => (b.clubSpeed === undefined ? undefined : -b.clubSpeed),
    min: 2,
  };
  const longest: Picker = { reason: { text: "飛得最遠", source: "模擬器數據" }, score: (b) => (b.carry === undefined ? undefined : -b.carry), min: 2 };
  const pickers = [target, typical, deviation, fastest, ...(hasCarry ? [longest] : [])];

  const picks: Pick[] = [];
  for (const p of pickers) {
    if (count(p.score) < p.min) continue;
    let best: PracticeBall | undefined;
    let bestScore = Infinity;
    for (const b of usable) {
      const s = p.score(b);
      if (s !== undefined && s < bestScore) {
        best = b;
        bestScore = s;
      }
    }
    if (!best) continue;
    const reason = p.reasonFor ? p.reasonFor(best) : p.reason;
    const existing = picks.find((x) => x.id === best!.shot.id);
    if (existing) existing.reasons.push(reason);
    else if (picks.length < MAX_PICK) picks.push({ id: best.shot.id, reasons: [reason] });
  }
  // 名額沒滿：用最近打的球補
  const rest = usable.filter((b) => !picks.some((x) => x.id === b.shot.id)).sort((a, b) => b.shot.createdAt - a.shot.createdAt);
  for (const b of rest) {
    if (picks.length >= MAX_PICK) break;
    picks.push({ id: b.shot.id, reasons: [{ text: "補足樣本：時間較近的一球", source: "影片觀察" }] });
  }
  return picks;
}

/** 隨機抽最多五球，不重複；rng 可換成固定序列方便測試 */
export function randomPick(balls: PracticeBall[], rng: () => number = Math.random): Pick[] {
  const pool = balls.filter(isUsable).map((b) => b.shot.id);
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, MAX_PICK).map((id) => ({ id, reasons: [{ text: "隨機抽中", source: "隨機" }] }));
}

/** 把已選的某一球換成另一球；換上的球標明是自己換的 */
export function replacePick(picks: Pick[], oldId: string, newId: string): Pick[] {
  if (picks.some((p) => p.id === newId)) return picks;
  return picks.map((p) => (p.id === oldId ? { id: newId, reasons: [{ text: "你換上的球", source: "自己挑選" }] } : p));
}

/** 自己選：勾選或取消，最多五球 */
export function togglePick(picks: Pick[], id: string): Pick[] {
  if (picks.some((p) => p.id === id)) return picks.filter((p) => p.id !== id);
  if (picks.length >= MAX_PICK) return picks;
  return [...picks, { id, reasons: [{ text: "你選的球", source: "自己挑選" }] }];
}

/** 已存的選擇在資料變動後仍要有效：刪掉的球、不能分析的球拿掉 */
export function validPicks(picks: Pick[], balls: PracticeBall[]): Pick[] {
  const ok = new Set(balls.filter(isUsable).map((b) => b.shot.id));
  const seen = new Set<string>();
  return picks.filter((p) => ok.has(p.id) && !seen.has(p.id) && seen.add(p.id)).slice(0, MAX_PICK);
}

const f1 = (n: number) => n.toFixed(1);
const f0 = (n: number) => n.toFixed(0);

/**
 * 整組統計：用這組所有能分析的球，不只挑出來的五球。
 * 每一項都標明有幾球有這個數據。
 */
export function groupStats(balls: PracticeBall[]): string[] {
  const usable = balls.filter(isUsable);
  const lines: string[] = [];
  const skipped = balls.length - usable.length;
  lines.push(`這組共 ${balls.length} 支影片，可分析 ${usable.length} 球${skipped ? `（${skipped} 支尚未分析或沒有揮桿數據）` : ""}`);
  const ratios = usable.map((b) => b.ratio).filter((v): v is number => v !== undefined);
  if (ratios.length) {
    const avg = ratios.reduce((a, v) => a + v, 0) / ratios.length;
    lines.push(`有節奏數據的 ${ratios.length} 球：平均 ${f1(avg)} : 1` + (ratios.length >= 2 ? `（${f1(Math.min(...ratios))}–${f1(Math.max(...ratios))}）` : ""));
  }
  const speeds = usable.filter((b) => b.clubSpeed !== undefined);
  if (speeds.length) {
    const avg = speeds.reduce((a, b) => a + b.clubSpeed!, 0) / speeds.length;
    const measured = speeds.filter((b) => b.speedMeasured).length;
    const note = measured === speeds.length ? "模擬器實測" : measured === 0 ? "影片估計" : `${measured} 球實測、${speeds.length - measured} 球影片估計`;
    lines.push(`有桿頭速度的 ${speeds.length} 球：平均 ${f0(avg)} mph（${note}）`);
  }
  const carries = usable.map((b) => b.carry).filter((v): v is number => v !== undefined);
  if (carries.length) {
    const avg = carries.reduce((a, v) => a + v, 0) / carries.length;
    lines.push(
      `有模擬器 Carry 的 ${carries.length} 球：平均 ${f0(avg)} 碼` + (carries.length >= 2 ? `，最遠和最近差 ${f0(Math.max(...carries) - Math.min(...carries))} 碼` : ""),
    );
  }
  const dirs = usable.map((b) => b.launchH).filter((v): v is number => v !== undefined);
  if (dirs.length) {
    const left = dirs.filter((v) => v < -2).length;
    const right = dirs.filter((v) => v > 2).length;
    const straight = dirs.length - left - right;
    const parts = [left ? `${left} 球偏左` : "", right ? `${right} 球偏右` : "", straight ? `${straight} 球大致正（左右 2° 內）` : ""].filter(Boolean);
    lines.push(`有出球方向數據的 ${dirs.length} 球中，${parts.join("、")}`);
  }
  return lines;
}

/** 說明這幾球是怎麼來的，避免把挑過的樣本當成整體表現 */
export function sampleNote(mode: PickMode, picks: Pick[], usableCount: number): string {
  const n = picks.length;
  if (n === 0) return "這組還沒有可以分析的球。";
  const replaced = picks.filter((p) => p.reasons.some((r) => r.text === "你換上的球")).length;
  const extra = replaced ? `，其中 ${replaced} 球是你換的` : "";
  const fewer = usableCount < MAX_PICK ? `這組只有 ${usableCount} 球可分析，全部列出。` : "";
  if (mode === "recommend") return `${fewer}系統挑的 ${n} 球代表球${extra}。這是刻意挑選的樣本，只用來比較；平均和分布請看整組統計。`;
  if (mode === "random") return `${fewer}從 ${usableCount} 球中隨機抽 ${n} 球${extra}。可以重抽，也可以替換任何一球。`;
  return `${fewer}你自己選的 ${n} 球。這是刻意挑選的樣本，只用來比較；平均和分布請看整組統計。`;
}

// ---- 選擇保留：同一組會記得上次的選法，直到更改或重新開始 ----

export interface SavedPick {
  mode: PickMode;
  picks: Pick[];
}

const pickKey = (day: string, club: string) => `golfcoach.pick.${day}|${club}`;

export function loadPick(day: string, club: string): SavedPick | undefined {
  try {
    const raw = localStorage.getItem(pickKey(day, club));
    return raw ? (JSON.parse(raw) as SavedPick) : undefined;
  } catch {
    return undefined;
  }
}

export function savePick(day: string, club: string, value: SavedPick | undefined): void {
  try {
    if (value) localStorage.setItem(pickKey(day, club), JSON.stringify(value));
    else localStorage.removeItem(pickKey(day, club));
  } catch {
    /* 存不進去只是下次要重選，不影響練習紀錄 */
  }
}
