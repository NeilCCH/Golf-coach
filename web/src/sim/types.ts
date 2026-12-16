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
export const SIM_FIELDS: { key: SimField; label: string; unit: string; directional?: boolean; signed?: boolean; digits: number }[] = [
  { key: "clubSpeed", label: "桿頭速度 Club Speed", unit: "mph", digits: 1 },
  { key: "ballSpeed", label: "球速 Ball Speed", unit: "mph", digits: 1 },
  { key: "smash", label: "擊球效率 Smash", unit: "", digits: 2 },
  { key: "aoa", label: "入射角 AOA", unit: "°", signed: true, digits: 1 },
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
  { key: "roll", label: "滾動 Roll", unit: "碼", signed: true, digits: 1 },
  { key: "total", label: "總距離 Total", unit: "碼", digits: 1 },
  { key: "lateral", label: "左右偏差 Lateral", unit: "碼", directional: true, digits: 1 },
];

/** 配重可以移動的方向 */
export type WeightDirection = "back" | "front" | "heel" | "toe";

export const weightDirectionLabel: Record<WeightDirection, string> = {
  back: "後方（深重心、高容錯）",
  front: "前方（低後旋）",
  heel: "跟部（幫助桿面閉合、抗右）",
  toe: "趾部（抗左）",
};

/**
 * 球桿「能怎麼調」。不同品牌的調整系統不同（配重螺絲、滑軌、套筒），
 * 這裡只記錄能調的方向，建議時就能轉成這支桿做得到的具體做法。
 */
export interface Adjustability {
  weights: WeightDirection[];
  /** 套筒可調桿面角度（loft） */
  sleeveLoft: boolean;
  /** 套筒可調 lie 角（直立／平） */
  sleeveLie: boolean;
}

/** AI 從網路查到的球桿原廠規格 */
export interface ClubSpecs {
  /** 查到的正式型號名稱 */
  model: string;
  /** 上市年份，查不到為空字串 */
  year: string;
  /** 可選的出廠桿面角度，例如 ["9°", "10.5°", "12°"] */
  lofts: string[];
  /** 套筒能怎麼調的說明，不可調為空字串 */
  sleeve: string;
  sleeveLoft: boolean;
  sleeveLie: boolean;
  /** 配重系統說明，沒有可調配重為空字串 */
  weightSystem: string;
  weights: WeightDirection[];
  /** 原廠標準桿身 */
  stockShafts: string[];
  /** 其他規格（體積、Lie、長度等） */
  otherSpecs: string[];
  /** 這支桿的設計特性：適合誰、球路傾向 */
  character: string;
  /** 查不確定的地方 */
  caveats: string[];
  confidence: "high" | "medium" | "low";
  sources: { title: string; url: string }[];
  /** 查詢時間（ISO） */
  fetchedAt: string;
}

/** 一支球桿的配置（欄位都是自由輸入）；型號欄位沿用 head 這個名稱 */
export interface Equipment {
  /** 球袋中的唯一識別 */
  id?: string;
  /** 對應「球桿」選單，例如「1 號木」 */
  club?: string;
  /** 能怎麼調；沒填代表未知 */
  adjustable?: Adjustability;
  /** 桿頭顯示名稱＝廠牌＋型號＋版本（舊資料只有這欄） */
  head: string;
  /** 桿頭廠牌，例如 TaylorMade */
  brand?: string;
  /** 桿頭型號，例如 Qi4D */
  model?: string;
  /** 版本，例如 標準版、LS、Max */
  version?: string;
  /** 桿身轉折點（木桿用）：低／中低／中／中高／高 */
  kickPoint?: string;
  loft: string;
  adjustments: string;
  shaft: string;
  /** 桿身重量（克），用來判斷輕桿身相關建議 */
  shaftWeight?: number;
  flex: string;
  notes: string;
  /** AI 上網查到的原廠規格（球友確認後才存） */
  specs?: ClubSpecs;
}

export const emptyEquipment: Equipment = { head: "", loft: "", adjustments: "", shaft: "", flex: "", notes: "" };

export type BagClub = Equipment & { id: string; club: string };

/** 木桿類（1 號木、球道木、小雞腿）有可調配重、套筒與轉折點欄位；其餘用鐵桿表單 */
export function isWoodType(club: string): boolean {
  return /木|小雞腿|混血|driver|wood|hybrid/i.test(club);
}

export const FLEX_OPTIONS = ["L", "A", "R", "SR", "S", "X", "TX"];
export const KICK_POINT_OPTIONS = ["低", "中低", "中", "中高", "高"];

const BRANDS = [
  "TaylorMade", "Callaway", "Titleist", "PING", "Cobra", "Mizuno", "Srixon", "Cleveland", "Honma", "XXIO",
  "Bridgestone", "PXG", "Wilson", "Yonex", "Tour Edge", "Majesty", "Epon", "Miura", "Romaro", "Onoff", "Fourteen",
];
const VERSION_WORDS = /^(標準版?|LS|Max|Max ?D|Max ?Lite|Max ?Fast|Draw|D|Tour|Pro|HL|SFT|X|Triple Diamond|◆◆◆|Mini|Plus|Fast|Lite|女用|左手)$/i;

/** 把舊資料的一行型號拆成廠牌／型號／版本（拆不出來就整行放型號） */
export function splitHead(head: string): { brand: string; model: string; version: string } {
  let rest = head.trim().replace(/\s+/g, " ");
  let brand = "";
  for (const b of BRANDS) {
    if (rest.toLowerCase().startsWith(b.toLowerCase() + " ") || rest.toLowerCase() === b.toLowerCase()) {
      brand = b;
      rest = rest.slice(b.length).trim();
      break;
    }
  }
  let version = "";
  const words = rest.split(" ");
  for (let n = Math.min(2, words.length - 1); n >= 1; n--) {
    const tail = words.slice(-n).join(" ");
    if (VERSION_WORDS.test(tail)) {
      version = tail;
      rest = words.slice(0, -n).join(" ");
      break;
    }
  }
  return { brand, model: rest, version };
}

/** 桿頭顯示名稱 */
export function headName(e: Pick<Equipment, "head" | "brand" | "model" | "version">): string {
  const parts = [e.brand, e.model, e.version].map((x) => x?.trim()).filter(Boolean);
  return parts.length ? parts.join(" ") : e.head;
}

/** 桿身一行說明：型號、重量、硬度、轉折點 */
export function shaftLine(e: Pick<Equipment, "shaft" | "shaftWeight" | "flex" | "kickPoint">): string {
  return [
    e.shaft,
    e.shaftWeight !== undefined ? `${e.shaftWeight} 克` : "",
    e.flex && `${e.flex} 硬度`,
    e.kickPoint && `${e.kickPoint}轉折`,
  ].filter(Boolean).join("，");
}

/** 舊資料補上拆好的欄位 */
export function withHeadParts<T extends Equipment>(e: T): T {
  if (e.brand || e.model || e.version || !e.head) return e;
  return { ...e, ...splitHead(e.head) };
}

export function newBagClub(club: string): BagClub {
  return { ...emptyEquipment, id: crypto.randomUUID(), club, adjustable: { weights: [], sleeveLoft: false, sleeveLie: false } };
}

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
