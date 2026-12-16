import type { CameraAngle, ShotRecord } from "../types";

/**
 * 從準備站姿猜拿的是木桿還是鐵桿。
 * 影片幾乎看不清楚球桿本身，但球桿越長，站得越寬（正面看得到）、手離身體越遠（後方看得到）。
 * 優先用球友自己的影片學：同機位木桿、鐵桿各有 3 支以上，就看這一球比較像哪一邊；
 * 還沒有足夠的影片時，只在站姿非常明顯時用一般球友的經驗值提醒。結果只是提示，不會自動改球桿。
 */

export type ClubKind = "wood" | "hybrid" | "iron";

export function clubKind(club: string): ClubKind {
  if (/小雞腿|混血|hybrid/i.test(club)) return "hybrid";
  if (/木|driver|wood/i.test(club)) return "wood";
  return "iron";
}

export const clubKindLabel: Record<ClubKind, string> = { wood: "木桿", hybrid: "小雞腿", iron: "鐵桿" };

/** 每種木桿／鐵桿各要幾支影片才用自己的數據 */
export const MIN_PER_KIND = 3;

/** 一般球友：正面腳踝寬÷肩寬，木桿約 1.2–1.4，中短鐵約 0.8–1.0；只在差很多時提醒 */
const GENERIC_WOOD_STANCE = 1.3;
const GENERIC_IRON_STANCE = 0.9;

export interface ClubGuess {
  kind: "wood" | "iron";
  basis: "personal" | "generic";
  /** 給球友看的依據 */
  reason: string;
}

function feature(shot: ShotRecord, angle: CameraAngle): number | undefined {
  const m = shot.metrics;
  return angle === "faceOn" ? m?.addressStance : m?.addressReach;
}

const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;

export function guessClubKind(shot: ShotRecord, videoShots: ShotRecord[]): ClubGuess | undefined {
  const angle = shot.setup.cameraAngle;
  const x = feature(shot, angle);
  if (x === undefined) return undefined;

  const others = videoShots.filter((s) => s.id !== shot.id && s.setup.cameraAngle === angle);
  const wood = others.filter((s) => clubKind(s.setup.club) === "wood").map((s) => feature(s, angle)).filter((v): v is number => v !== undefined);
  const iron = others.filter((s) => clubKind(s.setup.club) === "iron").map((s) => feature(s, angle)).filter((v): v is number => v !== undefined);
  const what = angle === "faceOn" ? "站寬" : "手離身體的距離";

  if (wood.length >= MIN_PER_KIND && iron.length >= MIN_PER_KIND) {
    const mw = mean(wood);
    const mi = mean(iron);
    // 兩組合併的標準差；太小就用下限，避免一點抖動就判斷
    const sq = [...wood.map((v) => (v - mw) ** 2), ...iron.map((v) => (v - mi) ** 2)];
    const sd = Math.max(Math.sqrt(sq.reduce((a, b) => a + b, 0) / Math.max(1, sq.length - 2)), angle === "faceOn" ? 0.06 : 0.04);
    // 這位球友木桿和鐵桿的站姿差不多：這個特徵分不出來，就不猜
    if (Math.abs(mw - mi) < 1.5 * sd) return undefined;
    const mid = (mw + mi) / 2;
    if (Math.abs(x - mid) < 0.5 * sd) return undefined;
    const woodSide = mw > mi ? x > mid : x < mid;
    return {
      kind: woodSide ? "wood" : "iron",
      basis: "personal",
      reason: `這一球的${what}比較接近你 ${woodSide ? wood.length : iron.length} 支${woodSide ? "木桿" : "鐵桿"}影片的平均。`,
    };
  }

  // 還沒有自己的數據：只用正面站寬，而且要差很多才提醒
  if (angle !== "faceOn") return undefined;
  if (x >= GENERIC_WOOD_STANCE) {
    return { kind: "wood", basis: "generic", reason: `兩腳站寬約肩寬的 ${x.toFixed(1)} 倍，一般拿木桿才會站這麼寬。` };
  }
  if (x <= GENERIC_IRON_STANCE) {
    return { kind: "iron", basis: "generic", reason: `兩腳站寬約肩寬的 ${x.toFixed(1)} 倍，比一般拿木桿時窄很多。` };
  }
  return undefined;
}

/** 猜的結果和記錄的球桿不一樣，才需要提醒；小雞腿介於兩者之間，不提醒 */
export function clubMismatch(shot: ShotRecord, videoShots: ShotRecord[]): ClubGuess | undefined {
  if (shot.clubChecked) return undefined;
  const kind = clubKind(shot.setup.club);
  if (kind === "hybrid") return undefined;
  const guess = guessClubKind(shot, videoShots);
  return guess && guess.kind !== kind ? guess : undefined;
}
