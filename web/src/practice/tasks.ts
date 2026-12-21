import { effectiveTempo } from "../analysis/tempo";
import { dayKey, type CoachItem } from "../report/daily";
import { idealRange } from "../sim/ranges";
import { activeShots, withDerived, type SimSession, type SimShot } from "../sim/types";
import { cameraAngleLabel, type ShotRecord } from "../types";

/**
 * 練習任務：把一項建議存下來，之後同一支桿的練習自動用同一個指標複測。
 * 沒辦法自動量的建議（例如姿勢），可以手動記一筆結果。
 */
export type TaskMetric = "ratio" | "smash" | "offline" | "carrySpread" | "carry" | "aoa";

export interface MetricInfo {
  label: string;
  unit: string;
  digits: number;
  /** 怎樣算進步 */
  better: "higher" | "lower" | "toward3";
  /** 從哪裡量 */
  from: "影片" | "模擬器";
  /** 預設練法（自己新增任務時用） */
  drill: string;
}

export const METRICS: Record<TaskMetric, MetricInfo> = {
  ratio: { label: "節奏比", unit: " : 1", digits: 1, better: "toward3", from: "影片", drill: "用口令「一、二、三－打」練習，讓上桿時間約為下桿的 3 倍" },
  smash: { label: "擊球效率", unit: "", digits: 2, better: "higher", from: "模擬器", drill: "先用七、八成力量打，用打點貼紙確認打點集中在甜蜜點" },
  offline: { label: "出球方向偏離（每球平均）", unit: "°", digits: 1, better: "lower", from: "模擬器", drill: "固定站位、球位和瞄準，先把出球方向收斂到左右 2° 內" },
  carrySpread: { label: "Carry 最遠最近差", unit: " 碼", digits: 0, better: "lower", from: "模擬器", drill: "固定準備流程與球位，每次調整只改一件事" },
  carry: { label: "平均 Carry", unit: " 碼", digits: 0, better: "higher", from: "模擬器", drill: "維持節奏和打點，再慢慢加速" },
  aoa: { label: "入射角", unit: "°", digits: 1, better: "higher", from: "模擬器", drill: "球位放在前腳跟內側，Tee 架高，準備時上半身微微往後傾" },
};

export const METRIC_KEYS = Object.keys(METRICS) as TaskMetric[];

export interface TaskNote {
  day: string;
  at: number;
  text: string;
}

export interface PracticeTask {
  id: string;
  createdAt: number;
  club: string;
  title: string;
  source: "模擬器" | "影片" | "自訂";
  drill: string[];
  /** 下次檢查（文字） */
  target?: string;
  /** 自動複測用的指標；沒有就只能手動記錄 */
  metric?: TaskMetric;
  /** 每次練幾球 */
  balls: number;
  /** 存任務那天的數字 */
  baseline?: { day: string; value: number; n: number; conditions: string[] };
  notes: TaskNote[];
  doneAt?: number;
}

/** 模擬器診斷對應的複測指標 */
const SIM_METRIC: Record<string, TaskMetric> = {
  "low-strike": "smash",
  "low-smash": "smash",
  "out-to-in": "offline",
  "open-face": "offline",
  "in-to-out": "offline",
  "closed-face": "offline",
  "negative-aoa": "aoa",
  consistency: "carrySpread",
  tempo: "ratio",
};

/** 一項報告建議要用哪個指標複測 */
export function metricFor(item: Pick<CoachItem, "title" | "source"> & { ruleId?: string }): TaskMetric | undefined {
  if (item.ruleId && SIM_METRIC[item.ruleId]) return SIM_METRIC[item.ruleId];
  if (item.title.includes("節奏")) return "ratio";
  return undefined;
}

export interface Measure {
  value: number;
  n: number;
  /** 量測條件，例如「影片 5 支（後方機位）」 */
  conditions: string[];
}

/** 這一天這支桿的模擬器球：場次的球，加上影片手動輸入、沒有連到場次的模擬器數據 */
function simPoolWithDevices(day: string, club: string, shots: ShotRecord[], sims: SimSession[]): { pool: SimShot[]; devices: string[] } {
  const pool: SimShot[] = [];
  const devices = new Set<string>();
  for (const s of sims) {
    if (s.club !== club || dayKey(s.createdAt) !== day) continue;
    const active = activeShots(s);
    for (const x of active) pool.push(withDerived(x));
    if (active.length && s.device.trim()) devices.add(s.device.trim());
  }
  for (const s of shots) {
    if (s.setup.club !== club || dayKey(s.createdAt) !== day || !s.simLink || s.simLink.sessionId) continue;
    pool.push(withDerived({ id: s.id, ...s.simLink }));
  }
  return { pool, devices: [...devices] };
}

const nums = (pool: SimShot[], f: (s: SimShot) => number | undefined) =>
  pool.map(f).filter((v): v is number => v !== undefined && Number.isFinite(v));
const mean = (v: number[]) => v.reduce((a, x) => a + x, 0) / v.length;

/** 量某一天某支桿的指標；沒有資料就是 undefined */
export function measureDay(metric: TaskMetric, day: string, club: string, shots: ShotRecord[], sims: SimSession[]): Measure | undefined {
  if (metric === "ratio") {
    const videos = shots.filter((s) => s.setup.club === club && dayKey(s.createdAt) === day);
    const tempos = videos.map((s) => effectiveTempo(s, shots)).filter((t) => t !== undefined);
    if (!tempos.length) return undefined;
    const angles = [...new Set(videos.filter((s) => effectiveTempo(s, shots)).map((s) => cameraAngleLabel[s.setup.cameraAngle].replace("（沿目標線）", "")))];
    const device = tempos.filter((t) => t.source === "device").length;
    const conditions = [`影片 ${tempos.length} 支（${angles.join("、")}機位）`];
    if (device) conditions.push(`其中 ${device} 支用自填設備節奏`);
    return { value: mean(tempos.map((t) => t.ratio)), n: tempos.length, conditions };
  }
  const { pool, devices } = simPoolWithDevices(day, club, shots, sims);
  const where = (k: number) => [`模擬器 ${k} 球${devices.length ? `（${devices.join("、")}）` : ""}`];
  let values: number[];
  switch (metric) {
    case "smash":
      values = nums(pool, (s) => s.smash);
      break;
    case "offline":
      values = nums(pool, (s) => (s.launchH === undefined ? undefined : Math.abs(s.launchH)));
      break;
    case "carry":
    case "carrySpread":
      values = nums(pool, (s) => s.carry);
      break;
    case "aoa":
      values = nums(pool, (s) => s.aoa);
      break;
  }
  if (metric === "carrySpread") {
    if (values.length < 2) return undefined;
    return { value: Math.max(...values) - Math.min(...values), n: values.length, conditions: where(values.length) };
  }
  if (!values.length) return undefined;
  return { value: mean(values), n: values.length, conditions: where(values.length) };
}

/** 條件只比種類（機位、模擬器），不比球數 */
const conditionKind = (c: string | undefined) => (c ?? "").replace(/\d+ (支|球)/, "").trim();

/** 用畫面上顯示的位數取整，差值才會和看到的數字一致 */
const roundTo = (v: number, digits: number) => Number(v.toFixed(digits));

/** 有資料的指標（自己新增任務時讓球友選） */
export function availableMetrics(day: string, club: string, shots: ShotRecord[], sims: SimSession[]): TaskMetric[] {
  return METRIC_KEYS.filter((m) => measureDay(m, day, club, shots, sims) !== undefined);
}

export function formatMetric(metric: TaskMetric, value: number): string {
  const info = METRICS[metric];
  return `${value.toFixed(info.digits)}${info.unit}`;
}

/** 達標的數字門檻（有的話） */
export function goalMet(metric: TaskMetric, value: number, club: string): boolean | undefined {
  switch (metric) {
    case "ratio":
      return value >= 2.5 && value <= 3.5;
    case "offline":
      return value <= 2;
    case "carrySpread":
      return value <= 15;
    case "aoa":
      return value >= 0;
    case "smash": {
      const min = idealRange("smash", club, undefined)?.min;
      return min === undefined ? undefined : value >= min;
    }
    case "carry":
      return undefined;
  }
}

export function goalText(metric: TaskMetric, club: string): string | undefined {
  switch (metric) {
    case "ratio":
      return "節奏比 2.5 ～ 3.5 : 1";
    case "offline":
      return "出球方向每球平均偏離 2° 內";
    case "carrySpread":
      return "Carry 最遠最近差 15 碼內";
    case "aoa":
      return "入射角 0° 以上";
    case "smash": {
      const min = idealRange("smash", club, undefined)?.min;
      return min === undefined ? undefined : `擊球效率 ≥ ${min.toFixed(2)}`;
    }
    case "carry":
      return "平均 Carry 比基準遠";
  }
}

/** 和基準比：進步、退步或持平 */
export function trend(metric: TaskMetric, base: number, value: number): "better" | "worse" | "same" {
  const info = METRICS[metric];
  const step = 10 ** -info.digits;
  base = roundTo(base, info.digits);
  value = roundTo(value, info.digits);
  const diff = Number((value - base).toFixed(info.digits));
  if (Math.abs(diff) < step / 2) return "same";
  if (info.better === "higher") return diff > 0 ? "better" : "worse";
  if (info.better === "lower") return diff < 0 ? "better" : "worse";
  const d0 = Math.abs(base - 3);
  const d1 = Math.abs(value - 3);
  if (Math.abs(d1 - d0) < step / 2) return "same";
  return d1 < d0 ? "better" : "worse";
}

export interface Attempt {
  day: string;
  value: number;
  n: number;
  conditions: string[];
  /** 和基準的差，帶正負號 */
  delta: string;
  trend: "better" | "worse" | "same";
  met?: boolean;
  /** 和基準條件不同的地方 */
  differs: string[];
}

/** 存任務之後，每次同一支桿的練習（自動量） */
export function attempts(task: PracticeTask, shots: ShotRecord[], sims: SimSession[]): Attempt[] {
  const metric = task.metric;
  const base = task.baseline;
  if (!metric) return [];
  const startDay = base?.day ?? dayKey(task.createdAt);
  const days = new Set<string>();
  for (const s of shots) if (s.setup.club === task.club) days.add(dayKey(s.createdAt));
  for (const s of sims) if (s.club === task.club) days.add(dayKey(s.createdAt));
  const out: Attempt[] = [];
  for (const day of [...days].filter((d) => d > startDay).sort()) {
    const m = measureDay(metric, day, task.club, shots, sims);
    if (!m) continue;
    const info = METRICS[metric];
    const diff = base ? Number((roundTo(m.value, info.digits) - roundTo(base.value, info.digits)).toFixed(info.digits)) : 0;
    // 差值的單位：節奏比和擊球效率不帶單位
    const unit = metric === "ratio" || metric === "smash" ? "" : info.unit;
    const differs: string[] = [];
    if (base && base.conditions[0] && conditionKind(m.conditions[0]) !== conditionKind(base.conditions[0])) {
      differs.push(`基準：${base.conditions[0]}；這次：${m.conditions[0]}`);
    }
    out.push({
      day,
      value: m.value,
      n: m.n,
      conditions: m.conditions,
      delta: base ? (diff === 0 ? "持平" : `${diff > 0 ? "+" : ""}${diff.toFixed(info.digits)}${unit}`) : "",
      trend: base ? trend(metric, base.value, m.value) : "same",
      met: goalMet(metric, roundTo(m.value, info.digits), task.club),
      differs,
    });
  }
  return out;
}

/** 從報告的一項建議建立任務，基準用那一天的數字 */
export function taskFromCoach(
  item: CoachItem & { ruleId?: string },
  club: string,
  day: string,
  shots: ShotRecord[],
  sims: SimSession[],
  now = Date.now(),
): PracticeTask {
  const metric = metricFor(item);
  const m = metric ? measureDay(metric, day, club, shots, sims) : undefined;
  return {
    id: crypto.randomUUID(),
    createdAt: now,
    club,
    title: item.title,
    source: item.source,
    drill: item.drill,
    target: item.target ?? (metric ? goalText(metric, club) : undefined),
    metric,
    balls: 10,
    baseline: m && metric ? { day, value: m.value, n: m.n, conditions: m.conditions } : undefined,
    notes: [],
  };
}

/** 自訂任務的標題；中英文之間空一格 */
export function taskTitle(metric: TaskMetric): string {
  const label = METRICS[metric].label;
  return /^[A-Za-z0-9]/.test(label) ? `改善 ${label}` : `改善${label}`;
}

/** 自己用一個指標建立任務（五球練習頁） */
export function taskFromMetric(metric: TaskMetric, club: string, day: string, shots: ShotRecord[], sims: SimSession[], now = Date.now()): PracticeTask {
  const info = METRICS[metric];
  const m = measureDay(metric, day, club, shots, sims);
  return {
    id: crypto.randomUUID(),
    createdAt: now,
    club,
    title: taskTitle(metric),
    source: "自訂",
    drill: [info.drill],
    target: goalText(metric, club),
    metric,
    balls: 10,
    baseline: m ? { day, value: m.value, n: m.n, conditions: m.conditions } : undefined,
    notes: [],
  };
}

/** 同一支桿、同一個標題、還在進行的任務 */
export function sameActive(tasks: PracticeTask[], club: string, title: string): PracticeTask | undefined {
  return tasks.find((t) => !t.doneAt && t.club === club && t.title === title);
}
