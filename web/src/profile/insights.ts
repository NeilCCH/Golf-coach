import { classifyBallFlight } from "../sim/diagnose";
import { idealRange } from "../sim/ranges";
import { activeShots, average, isDriver, withDerived, type SimSession, type SimShot } from "../sim/types";
import type { Handedness, ShotRecord } from "../types";
import { MISS_OPTIONS, type Miss, type PlayerProfile } from "./types";

/** 樣本少於這個球數時，比對結果只當參考 */
export const MIN_SHOTS_FOR_COMPARISON = 5;

export interface ClubInsight {
  club: string;
  sessions: number;
  shots: number;
  clubSpeed?: number;
  smash?: number;
  smashSd?: number;
  carry?: number;
  total?: number;
  /** 出球方向的標準差（度） */
  launchHSd?: number;
  /** 最常見的球路與佔比 */
  dominantFlight?: { name: string; share: number };
}

export interface TempoInsight {
  videos: number;
  backswing: number;
  downswing: number;
  ratio: number;
}

export interface Insights {
  totalShots: number;
  clubs: ClubInsight[];
  tempo?: TempoInsight;
  /** 自述與數據的比對 */
  comparisons: string[];
}

interface TaggedShot {
  shot: SimShot;
  club: string;
  handedness: Handedness;
}

function sd(values: number[]): number | undefined {
  if (values.length < 2) return undefined;
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  return Math.sqrt(values.reduce((a, b) => a + (b - mean) ** 2, 0) / (values.length - 1));
}

const numbers = (shots: SimShot[], key: keyof SimShot) =>
  shots.map((s) => s[key]).filter((v): v is number => typeof v === "number" && Number.isFinite(v));

/** 依慣用手，判斷每一種失誤在這一球有沒有出現；資料不夠判斷時回傳 undefined */
function missOccurred(miss: Miss, t: TaggedShot): boolean | undefined {
  const s = t.shot;
  const pullSign = t.handedness === "right" ? -1 : 1;
  switch (miss) {
    case "pull":
      return s.launchH === undefined ? undefined : s.launchH * pullSign > 2;
    case "push":
      return s.launchH === undefined ? undefined : s.launchH * pullSign < -2;
    case "slice":
      return s.spinAxis === undefined ? undefined : s.spinAxis * -pullSign > 2;
    case "hook":
      return s.spinAxis === undefined ? undefined : s.spinAxis * -pullSign < -2;
    case "low":
    case "high": {
      const range = idealRange("launchV", t.club, s.clubSpeed);
      if (s.launchV === undefined || !range?.min || !range.max) return undefined;
      return miss === "low" ? s.launchV < range.min : s.launchV > range.max;
    }
    default:
      return undefined; // 打薄、打厚從模擬器數字看不準，不比對
  }
}

/** 「200–220 碼」→ [200, 220]；「180 碼以下」→ [0, 180]；「260 碼以上」→ [260, 400] */
export function parseCarryRange(text: string): [number, number] | undefined {
  const nums = text.match(/\d+/g)?.map(Number);
  if (!nums?.length) return undefined;
  if (nums.length >= 2) return [nums[0], nums[1]];
  if (text.includes("以下")) return [0, nums[0]];
  if (text.includes("以上")) return [nums[0], 400];
  return undefined;
}

export function computeInsights(sessions: SimSession[], videos: ShotRecord[], profile?: PlayerProfile): Insights {
  const tagged: TaggedShot[] = sessions.flatMap((session) =>
    activeShots(session).map((shot) => ({ shot: withDerived(shot), club: session.club, handedness: session.handedness })),
  );

  const clubs: ClubInsight[] = [];
  for (const club of [...new Set(tagged.map((t) => t.club))]) {
    const group = tagged.filter((t) => t.club === club);
    const shots = group.map((t) => t.shot);
    const flights = group
      .map((t) => classifyBallFlight(t.shot.launchH, t.shot.spinAxis, t.handedness))
      .filter((f): f is string => !!f);
    let dominantFlight: ClubInsight["dominantFlight"];
    if (flights.length) {
      const counts = new Map<string, number>();
      for (const f of flights) counts.set(f, (counts.get(f) ?? 0) + 1);
      const [name, count] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
      dominantFlight = { name, share: count / flights.length };
    }
    clubs.push({
      club,
      sessions: sessions.filter((s) => s.club === club && activeShots(s).length > 0).length,
      shots: shots.length,
      clubSpeed: average(shots, "clubSpeed"),
      smash: average(shots, "smash"),
      smashSd: sd(numbers(shots, "smash")),
      carry: average(shots, "carry"),
      total: average(shots, "total"),
      launchHSd: sd(numbers(shots, "launchH")),
      dominantFlight,
    });
  }
  // 依常見球袋順序：木桿在前、挖起桿在後；樣本多的排前面
  clubs.sort((a, b) => (isDriver(b.club) ? 1 : 0) - (isDriver(a.club) ? 1 : 0) || b.shots - a.shots);

  const timed = videos.filter((v) => v.metrics?.backswingSeconds && v.metrics.downswingSeconds);
  let tempo: TempoInsight | undefined;
  if (timed.length) {
    const backswing = timed.reduce((a, v) => a + v.metrics!.backswingSeconds!, 0) / timed.length;
    const downswing = timed.reduce((a, v) => a + v.metrics!.downswingSeconds!, 0) / timed.length;
    tempo = { videos: timed.length, backswing, downswing, ratio: backswing / downswing };
  }

  const comparisons: string[] = [];
  if (profile?.updatedAt && tagged.length > 0) {
    const percent = (n: number) => `${Math.round(n * 100)}%`;
    for (const option of MISS_OPTIONS) {
      const results = tagged.map((t) => missOccurred(option.value, t)).filter((r): r is boolean => r !== undefined);
      if (results.length < MIN_SHOTS_FOR_COMPARISON) continue;
      const share = results.filter(Boolean).length / results.length;
      const claimed = profile.misses.includes(option.value);
      if (claimed && share < 0.25) {
        comparisons.push(`你認為常「${option.label}」，但 ${results.length} 球裡只有 ${percent(share)} 是這樣`);
      } else if (!claimed && share >= 0.5) {
        comparisons.push(`你沒有選「${option.label}」，但 ${results.length} 球裡有 ${percent(share)} 是這樣`);
      } else if (claimed && share >= 0.5) {
        comparisons.push(`「${option.label}」和數據一致（${percent(share)} 的球）`);
      }
    }
    // 「右曲」常常其實是起球就偏左：點出路徑問題
    const pullFade = tagged.filter((t) => missOccurred("pull", t) && missOccurred("slice", t)).length;
    if (profile.misses.includes("slice") && tagged.length >= MIN_SHOTS_FOR_COMPARISON && pullFade / tagged.length >= 0.4) {
      comparisons.push("你說的右曲，多數是「起球就偏左、再往右曲」（Pull Fade），主因在路徑由外向內，不只是桿面打開");
    }
    const driver = clubs.find((c) => isDriver(c.club));
    const claimedCarry = parseCarryRange(profile.driverCarry);
    if (driver?.carry !== undefined && claimedCarry && driver.shots >= MIN_SHOTS_FOR_COMPARISON) {
      const [lo, hi] = claimedCarry;
      if (driver.carry < lo - 10) comparisons.push(`一號木你估 ${profile.driverCarry}，模擬器平均飛行距離 ${driver.carry.toFixed(0)} 碼，比預估短`);
      else if (driver.carry > hi + 10) comparisons.push(`一號木你估 ${profile.driverCarry}，模擬器平均飛行距離 ${driver.carry.toFixed(0)} 碼，比預估遠`);
    }
  }

  return { totalShots: tagged.length, clubs, tempo, comparisons };
}

/** 給 AI 的數據側寫摘要 */
export function insightLines(insights: Insights): string[] {
  if (insights.totalShots === 0 && !insights.tempo) return ["（還沒有累積數據）"];
  const lines = insights.clubs.map((c) => {
    const parts = [`${c.shots} 球`];
    if (c.clubSpeed !== undefined) parts.push(`桿速 ${c.clubSpeed.toFixed(0)} mph`);
    if (c.smash !== undefined) parts.push(`Smash ${c.smash.toFixed(2)}${c.smashSd !== undefined ? `±${c.smashSd.toFixed(2)}` : ""}`);
    if (c.carry !== undefined) parts.push(`Carry ${c.carry.toFixed(0)} 碼`);
    if (c.launchHSd !== undefined) parts.push(`出球方向散佈 ±${c.launchHSd.toFixed(1)}°`);
    if (c.dominantFlight) parts.push(`最常見球路 ${c.dominantFlight.name}（${Math.round(c.dominantFlight.share * 100)}%）`);
    return `${c.club}：${parts.join("、")}`;
  });
  if (insights.tempo) {
    const t = insights.tempo;
    lines.push(`揮桿節奏（${t.videos} 支影片平均）：上桿 ${t.backswing.toFixed(2)} 秒／下桿 ${t.downswing.toFixed(2)} 秒，${t.ratio.toFixed(2)} : 1`);
  }
  for (const c of insights.comparisons) lines.push(`自述對照：${c}`);
  return lines;
}
