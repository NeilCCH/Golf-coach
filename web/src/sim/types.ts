import type { Handedness } from "../types";

/**
 * 一球的模擬器數據。單位：速度 mph、距離碼、高度英尺、角度度、轉速 rpm。
 * 左右方向一律「右為正、左為負」（以球友面向目標時的左右）。
 */
export interface SimShot {
  id: string;
  /** 不列入統計（誤擊、空揮、重複紀錄） */
  excluded?: boolean;
  clubSpeed?: number;
  ballSpeed?: number;
  smash?: number;
  aoa?: number;
  launchV?: number;
  launchH?: number;
  spinLoft?: number;
  spin?: number;
  spinAxis?: number;
  clubPath?: number;
  faceAngle?: number;
  dynamicLoft?: number;
  height?: number;
  flightTime?: number;
  carry?: number;
  roll?: number;
  total?: number;
  lateral?: number;
  shotType?: string;
}

export type SimField = Exclude<keyof SimShot, "id" | "excluded" | "shotType">;

/** 每個欄位的顯示名稱、單位與是否為左右方向 */
export const SIM_FIELDS: { key: SimField; label: string; unit: string; directional?: boolean; digits: number }[] = [
  { key: "clubSpeed", label: "桿頭速度 Club Speed", unit: "mph", digits: 1 },
  { key: "ballSpeed", label: "球速 Ball Speed", unit: "mph", digits: 1 },
  { key: "smash", label: "擊球效率 Smash", unit: "", digits: 2 },
  { key: "aoa", label: "入射角 AOA", unit: "°", digits: 1 },
  { key: "launchV", label: "起飛角 Launch V", unit: "°", digits: 1 },
  { key: "launchH", label: "出球方向 Launch H", unit: "°", directional: true, digits: 1 },
  { key: "spinLoft", label: "後旋夾角 Spin Loft", unit: "°", digits: 1 },
  { key: "spin", label: "後旋 Spin", unit: "rpm", digits: 0 },
  { key: "spinAxis", label: "旋轉軸 Spin Axis", unit: "°", directional: true, digits: 1 },
  { key: "clubPath", label: "桿頭路徑 Club Path", unit: "°", directional: true, digits: 1 },
  { key: "faceAngle", label: "桿面角 Face Angle", unit: "°", directional: true, digits: 1 },
  { key: "dynamicLoft", label: "動態桿面角 Dynamic Loft", unit: "°", digits: 1 },
  { key: "height", label: "最高點 Height", unit: "ft", digits: 1 },
  { key: "flightTime", label: "飛行時間 Flight Time", unit: "秒", digits: 1 },
  { key: "carry", label: "飛行距離 Carry", unit: "碼", digits: 1 },
  { key: "roll", label: "滾動 Roll", unit: "碼", digits: 1 },
  { key: "total", label: "總距離 Total", unit: "碼", digits: 1 },
  { key: "lateral", label: "左右偏差 Lateral", unit: "碼", directional: true, digits: 1 },
];

/** 球具配置（目前以一號木為主，欄位都是自由輸入） */
export interface Equipment {
  head: string;
  loft: string;
  adjustments: string;
  shaft: string;
  /** 桿身重量（克），用來判斷輕桿身相關建議 */
  shaftWeight?: number;
  flex: string;
  notes: string;
}

export const emptyEquipment: Equipment = { head: "", loft: "", adjustments: "", shaft: "", flex: "", notes: "" };

/** 揮桿節奏（秒），可手動輸入或從揮桿影片帶入 */
export interface Tempo {
  backswing: number;
  downswing: number;
  source: "manual" | "video";
}

export interface SimCoachFeedback {
  summary: string;
  diagnoses: { title: string; evidence: string[]; confidence: "high" | "medium" | "low" }[];
  actions: { priority: number; title: string; how: string; retest: string }[];
  equipment: { advice: string; reason: string; when: string }[];
  avoid: string[];
  data_gaps: string[];
}

export interface SimSession {
  id: string;
  createdAt: number;
  club: string;
  handedness: Handedness;
  /** 模擬器品牌或場地，方便日後比較 */
  device: string;
  note: string;
  shots: SimShot[];
  tempo?: Tempo;
  /** 建立場次當下的球具配置快照 */
  equipment?: Equipment;
  coach?: SimCoachFeedback;
  coachedAt?: number;
}

export function isDriver(club: string): boolean {
  return club.includes("1 號木") || /driver/i.test(club);
}

/** 有效（未排除）且至少有一個數字的球 */
export function activeShots(session: SimSession): SimShot[] {
  return session.shots.filter((s) => !s.excluded && SIM_FIELDS.some((f) => s[f.key] !== undefined));
}

/** 補上可以推算的欄位：Smash＝球速÷桿速、Total＝Carry＋Roll */
export function withDerived(shot: SimShot): SimShot {
  const s = { ...shot };
  if (s.smash === undefined && s.ballSpeed && s.clubSpeed) s.smash = Math.round((s.ballSpeed / s.clubSpeed) * 100) / 100;
  if (s.total === undefined && s.carry !== undefined && s.roll !== undefined) s.total = s.carry + s.roll;
  return s;
}

export function average(shots: SimShot[], key: SimField): number | undefined {
  const values = shots.map((s) => s[key]).filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  if (values.length === 0) return undefined;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

export function spread(shots: SimShot[], key: SimField): number | undefined {
  const values = shots.map((s) => s[key]).filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  if (values.length < 2) return undefined;
  return Math.max(...values) - Math.min(...values);
}

/** 方向數字轉文字：-4.8 → 「4.8° L」 */
export function formatValue(key: SimField, value: number | undefined): string {
  if (value === undefined) return "—";
  const field = SIM_FIELDS.find((f) => f.key === key)!;
  const n = Math.abs(value).toFixed(field.digits);
  if (field.directional) {
    const unit = field.unit === "°" ? "°" : ` ${field.unit}`;
    if (Math.abs(value) < 0.05) return `0${unit}`;
    return `${n}${unit} ${value < 0 ? "L" : "R"}`;
  }
  const text = value.toFixed(field.digits);
  return field.unit ? `${text}${field.unit === "°" ? "°" : ` ${field.unit}`}` : text;
}

/** 上桿、下桿都有填才算有效的節奏 */
export function validTempo(session: SimSession): Tempo | undefined {
  const t = session.tempo;
  return t && t.backswing > 0 && t.downswing > 0 ? t : undefined;
}
