import { isDriver, type SimField } from "./types";

export type RangeStatus = "ok" | "low" | "high" | "info";

export interface IdealRange {
  min?: number;
  max?: number;
  /** 顯示用的理想區間文字 */
  text: string;
}

/** 依球桿類別的擊球效率（Smash）理想區間 */
function smashRange(club: string): [number, number] {
  if (isDriver(club)) return [1.45, 1.5];
  if (/木|小雞腿|混血/.test(club)) return [1.42, 1.48];
  if (/[34] 號鐵/.test(club)) return [1.36, 1.42];
  if (/[567] 號鐵/.test(club)) return [1.33, 1.4];
  if (/[89] 號鐵/.test(club)) return [1.28, 1.36];
  return [1.15, 1.28]; // 挖起桿
}

const round = (n: number, step: number) => Math.round(n / step) * step;
const fmt = (n: number, digits = 0) => n.toFixed(digits);

/**
 * 依桿頭速度推算一號木的理想區間（參考常見發射監測器的最佳化建議，數值為練習參考，非絕對）。
 * 桿速越慢，需要越高的起飛角與稍多的後旋來維持滯空。
 * 非一號木目前只提供擊球效率與方向類的區間。
 */
export function idealRange(key: SimField, club: string, clubSpeed: number | undefined): IdealRange | undefined {
  const driver = isDriver(club);
  const cs = clubSpeed && clubSpeed > 40 && clubSpeed < 160 ? clubSpeed : undefined;
  const [smashMin, smashMax] = smashRange(club);
  const between = (min: number, max: number, digits = 0, unit = ""): IdealRange => ({
    min,
    max,
    text: `${fmt(min, digits)} – ${fmt(max, digits)}${unit}`,
  });

  switch (key) {
    case "smash":
      return between(smashMin, smashMax, 2);
    case "ballSpeed":
      return cs ? between(round(cs * smashMin, 1), round(cs * smashMax, 1), 0, " mph") : undefined;
    case "launchH":
      return { min: -2, max: 2, text: "左右 2° 內" };
    case "spinAxis":
      return { min: -3, max: 3, text: "左右 3° 內" };
    case "lateral": {
      const limit = driver ? 15 : 8;
      return { min: -limit, max: limit, text: `左右 ${limit} 碼內` };
    }
  }

  if (!driver) return undefined;
  switch (key) {
    case "aoa":
      return between(2, 5, 0, "°");
    case "spinLoft":
      return between(10, 14, 0, "°");
    case "roll":
      return between(15, 30, 0, " 碼");
  }
  if (!cs) return undefined;
  const scale = cs / 100;
  switch (key) {
    case "launchV": {
      const center = 13 + (100 - cs) * 0.1;
      return between(round(center - 1, 0.5), round(center + 1, 0.5), 1, "°");
    }
    case "spin": {
      const center = 2200 + (100 - cs) * 20;
      return between(round(center - 200, 50), round(center + 200, 50), 0, " rpm");
    }
    case "height":
      return between(round(75 * scale, 1), round(95 * scale, 1), 0, " ft");
    case "flightTime":
      return between(round(5.5 * scale, 0.1), round(6.5 * scale, 0.1), 1, " 秒");
    case "carry":
      return between(round(2.35 * cs, 1), round(2.45 * cs, 1), 0, " 碼");
    case "total":
      return between(round(2.55 * cs, 1), round(2.7 * cs, 1), 0, " 碼");
  }
  return undefined;
}

export function rangeStatus(value: number | undefined, range: IdealRange | undefined): RangeStatus {
  if (value === undefined || !range) return "info";
  if (range.min !== undefined && value < range.min) return "low";
  if (range.max !== undefined && value > range.max) return "high";
  return "ok";
}

/** 狀態文字；方向類欄位改說左右 */
export function statusLabel(key: SimField, status: RangeStatus): string {
  if (status === "ok") return "理想";
  if (status === "info") return "";
  if (key === "launchH" || key === "lateral") return status === "low" ? "偏左" : "偏右";
  if (key === "spinAxis") return status === "low" ? "左旋偏大" : "右旋偏大";
  return status === "low" ? "偏低" : "偏高";
}
