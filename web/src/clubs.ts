import { CLUBS } from "./types";

export type ClubArtKind = "driver" | "wood" | "hybrid" | "iron" | "wedge";

/** 這支桿要畫成哪一種桿頭 */
export function clubKindOf(club: string): ClubArtKind {
  if (club.includes("小雞腿") || club.includes("混血") || /hybrid/i.test(club)) return "hybrid";
  if (club.startsWith("1 號木") || /driver/i.test(club)) return "driver";
  if (club.includes("木") || /wood/i.test(club)) return "wood";
  if (/^[PASLG] 桿$/.test(club) || club.includes("挖起") || /wedge/i.test(club)) return "wedge";
  return "iron";
}

/** 顯示用的全名：「1 號木」→「1 號木桿」、「7 號鐵」→「7 號鐵桿」 */
export function clubDisplayName(club: string): string {
  if (/號(木|鐵)$/.test(club)) return `${club}桿`;
  return club;
}

/** 依球袋順序排（1 號木在前）；清單外的舊名稱放最後 */
export function clubOrder(club: string): number {
  const i = CLUBS.indexOf(club);
  return i >= 0 ? i : CLUBS.length;
}
