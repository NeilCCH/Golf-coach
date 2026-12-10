import type { Handedness } from "../types";

/** 球友自己才知道的事（第一層）。可以量的特性由 App 從數據計算，不在這裡問。 */
export interface PlayerProfile {
  handedness: Handedness;
  scoreRange: string;
  yearsPlaying: string;
  misses: Miss[];
  driverCarry: string;
  goals: string[];
  limitations: string[];
  limitationNote: string;
  venues: string[];
  practicePerWeek: string;
  updatedAt: number;
}

export type Miss = "slice" | "hook" | "pull" | "push" | "thin" | "fat" | "high" | "low";

export const MISS_OPTIONS: { value: Miss; label: string }[] = [
  { value: "slice", label: "右曲（Slice／Fade）" },
  { value: "hook", label: "左曲（Hook／Draw）" },
  { value: "pull", label: "起球偏左（拉）" },
  { value: "push", label: "起球偏右（推）" },
  { value: "thin", label: "打薄" },
  { value: "fat", label: "打厚（挖地）" },
  { value: "high", label: "彈道太高" },
  { value: "low", label: "彈道太低" },
];

export const SCORE_OPTIONS = ["還沒下過場", "110 以上", "100–110", "90–100", "80–90", "80 以下"];
export const YEARS_OPTIONS = ["未滿 1 年", "1–3 年", "3–5 年", "5–10 年", "10 年以上"];
export const CARRY_OPTIONS = ["不確定", "180 碼以下", "180–200 碼", "200–220 碼", "220–240 碼", "240–260 碼", "260 碼以上"];
export const GOAL_OPTIONS = ["打更遠", "方向更穩", "擊球更扎實", "降低桿數", "短桿與推桿", "找適合的球具"];
export const LIMITATION_OPTIONS = ["腰背", "肩膀", "手肘／手腕", "膝蓋", "柔軟度較差"];
export const VENUE_OPTIONS = ["練習場", "室內模擬器", "球場"];
export const FREQUENCY_OPTIONS = ["每週不到 1 次", "每週 1–2 次", "每週 3 次以上"];

export const emptyProfile = (handedness: Handedness): PlayerProfile => ({
  handedness,
  scoreRange: "",
  yearsPlaying: "",
  misses: [],
  driverCarry: "",
  goals: [],
  limitations: [],
  limitationNote: "",
  venues: [],
  practicePerWeek: "",
  updatedAt: 0,
});

/** 給 AI 的球友自述 */
export function profileLines(p: PlayerProfile | undefined): string[] {
  if (!p || !p.updatedAt) return ["（未填寫球友檔案）"];
  const misses = p.misses.map((m) => MISS_OPTIONS.find((o) => o.value === m)?.label).filter(Boolean);
  return [
    p.scoreRange && `平均桿數：${p.scoreRange}`,
    p.yearsPlaying && `球齡：${p.yearsPlaying}`,
    misses.length && `自認常見失誤：${misses.join("、")}`,
    p.driverCarry && `自估一號木飛行距離：${p.driverCarry}`,
    p.goals.length && `練習目標：${p.goals.join("、")}`,
    (p.limitations.length || p.limitationNote) &&
      `身體限制：${[...p.limitations, p.limitationNote].filter(Boolean).join("、")}（建議的練習要避開會加重負擔的動作）`,
    p.venues.length && `常練習的地方：${p.venues.join("、")}`,
    p.practicePerWeek && `練習頻率：${p.practicePerWeek}`,
  ].filter(Boolean) as string[];
}
