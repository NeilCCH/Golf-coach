import type { CameraAngle, ShotRecord } from "../types";
import { activeShots, withDerived, type SimSession } from "../sim/types";

/**
 * 用影片量到的手速，配合球友自己的模擬器實測數據，估計桿頭速度、球速和飛行距離。
 *
 * 做法：
 * 1. 手速（軀幹長度／秒）× 球桿長度係數 ≈ 正比於桿頭速度。
 * 2. 比例 k 用「同一球有影片又有模擬器數據」的配對求出（同機位，至少 MIN_POINTS 球）。
 * 3. 距離＝估計桿速 × 這支桿的 carry／桿速比（優先用球友自己的模擬器數據）。
 */

export const MIN_POINTS = 5;

/** 標準球桿長度（吋）；桿頭速度大致與「手臂＋球桿」半徑成正比 */
const CLUB_LENGTH: [RegExp, number][] = [
  [/1 號木|driver/i, 45.75],
  [/3 號木/, 43],
  [/4 號木/, 42.5],
  [/5 號木/, 42],
  [/7 號木/, 41.5],
  [/9 號木/, 41],
  [/fairway|木/i, 42.5],
  [/2 號小雞腿/, 41],
  [/3 號小雞腿/, 40.5],
  [/4 號小雞腿/, 40],
  [/5 號小雞腿/, 39.5],
  [/6 號小雞腿/, 39],
  [/小雞腿|混血|hybrid/i, 40.5],
  [/3 號鐵/, 39.25],
  [/4 號鐵/, 38.75],
  [/5 號鐵/, 38.25],
  [/6 號鐵/, 37.75],
  [/7 號鐵/, 37.25],
  [/8 號鐵/, 36.75],
  [/9 號鐵/, 36.25],
  [/P 桿/, 35.75],
  [/A 桿/, 35.5],
  [/S 桿/, 35.25],
  [/L 桿/, 35],
];

/** 手臂長約 25 吋：轉動半徑 ≈ 手臂＋球桿 */
const ARM = 25;

export function clubLength(club: string): number {
  return CLUB_LENGTH.find(([re]) => re.test(club))?.[1] ?? 37.25;
}

/** 換算到 1 號木的長度係數 */
export function lengthFactor(club: string): number {
  return (ARM + clubLength(club)) / (ARM + 45.75);
}

/** 一般業餘球友的 carry／桿速（碼／mph）與擊球效率，沒有個人數據時參考 */
const GENERIC: [RegExp, number, number][] = [
  [/1 號木|driver/i, 2.25, 1.45],
  [/3 號木|4 號木/, 2.15, 1.43],
  [/5 號木|7 號木|9 號木|fairway|木/i, 2.1, 1.42],
  [/小雞腿|混血|hybrid/i, 2.0, 1.4],
  [/3 號鐵/, 1.97, 1.38],
  [/4 號鐵/, 1.95, 1.37],
  [/5 號鐵/, 1.92, 1.36],
  [/6 號鐵/, 1.89, 1.35],
  [/7 號鐵/, 1.85, 1.33],
  [/8 號鐵/, 1.8, 1.31],
  [/9 號鐵/, 1.72, 1.29],
  [/P 桿/, 1.65, 1.26],
  [/A 桿/, 1.55, 1.23],
  [/S 桿/, 1.45, 1.2],
  [/L 桿/, 1.3, 1.15],
];

function generic(club: string): { carryPerMph: number; smash: number } {
  const g = GENERIC.find(([re]) => re.test(club)) ?? GENERIC[7];
  return { carryPerMph: g[1], smash: g[2] };
}

export interface CalibrationPoint {
  shotId: string;
  club: string;
  cameraAngle: CameraAngle;
  /** 手速 × 長度係數 */
  feature: number;
  clubSpeed: number;
}

export function calibrationPoints(videoShots: ShotRecord[]): CalibrationPoint[] {
  return videoShots.flatMap((s) => {
    const hand = s.metrics?.handSpeed;
    const speed = s.simLink?.clubSpeed;
    if (!hand || !speed || hand <= 0 || speed <= 0) return [];
    return [{ shotId: s.id, club: s.setup.club, cameraAngle: s.setup.cameraAngle, feature: hand * lengthFactor(s.setup.club), clubSpeed: speed }];
  });
}

export interface SpeedModel {
  /** 桿速 ≈ k × feature */
  k: number;
  n: number;
  /** 約 85% 把握的誤差（mph） */
  errorMph: number;
}

/** 比例取中位數（不怕少數離群值），誤差用殘差 RMS × 1.5，至少 ±2 mph */
export function fitModel(points: CalibrationPoint[]): SpeedModel | undefined {
  if (points.length < MIN_POINTS) return undefined;
  const k = median(points.map((p) => p.clubSpeed / p.feature));
  const rms = Math.sqrt(points.reduce((a, p) => a + (p.clubSpeed - k * p.feature) ** 2, 0) / points.length);
  return { k, n: points.length, errorMph: Math.max(2, rms * 1.5) };
}

export interface Range {
  value: number;
  lo: number;
  hi: number;
}

export interface SpeedEstimate {
  handSpeed: number;
  cameraAngle: CameraAngle;
  /** 這個機位已有的校正球數（不含這一球） */
  calibrated: number;
  needed: number;
  clubSpeed?: Range;
  ballSpeed?: Range;
  carry?: Range;
  /** 距離換算的依據 */
  basis?: { personal: boolean; n: number };
  /** 這一球有模擬器實測時，拿來對照 */
  actual?: { clubSpeed?: number; ballSpeed?: number; carry?: number };
  /** 下桿取樣太少，手速不準 */
  lowFrameRate: boolean;
  /** true＝用你的配對數據校正過；false＝一般比例粗估 */
  calibratedModel?: boolean;
  /** 沒有配對校正時，拿來修正粗估的參考：你模擬器這支桿的桿速，或自估的一號木距離 */
  prior?: { source: "sim" | "profile"; value: number; n?: number };
  /** 影片算出來的桿速高得不合理，已壓回上限 */
  capped?: boolean;
}

/** 一號木桿速合理上限（mph）；職業選手平均約 115，長打選手才超過 120–125 */
export const MAX_DRIVER_MPH = 125;

/** 自估一號木飛行距離（設定裡的選項）→ 大約的一號木桿速 */
const PROFILE_CARRY: [RegExp, number][] = [
  [/180 碼以下/, 170],
  [/180–200/, 190],
  [/200–220/, 210],
  [/220–240/, 230],
  [/240–260/, 250],
  [/260 碼以上/, 270],
];

/** 你這支桿的模擬器桿速（模擬器紀錄＋其他影片對應的實測） */
function personalClubSpeeds(club: string, simSessions: SimSession[], videoShots: ShotRecord[], excludeShotId: string): number[] {
  const out: number[] = [];
  const seen = new Set<string>();
  for (const session of simSessions) {
    if (session.club !== club) continue;
    for (const raw of activeShots(session)) {
      seen.add(raw.id);
      if (raw.clubSpeed) out.push(raw.clubSpeed);
    }
  }
  for (const v of videoShots) {
    const l = v.simLink;
    if (v.id === excludeShotId || v.setup.club !== club || !l?.clubSpeed || (l.simShotId && seen.has(l.simShotId))) continue;
    out.push(l.clubSpeed);
  }
  return out;
}

/** 兩個估計依誤差加權平均（誤差越小權重越大） */
function blend(a: number, sa: number, b: number, sb: number): { value: number; sd: number } {
  const wa = 1 / (sa * sa);
  const wb = 1 / (sb * sb);
  return { value: (a * wa + b * wb) / (wa + wb), sd: Math.sqrt(1 / (wa + wb)) };
}

/**
 * 還沒校正時的一般比例（桿速 mph ÷（手速 × 長度係數））。
 * 依據：一號木桿頭速度約為雙手最高速度的 4.5 倍；2D 影片只量得到平面上的分量，
 * 後方機位約量到 6 成、正面機位約 8 成半。軀幹長約 50 公分。
 */
const GENERIC_K: Record<CameraAngle, number> = { downTheLine: 8.4, faceOn: 5.9 };

/** 軀幹（骨盆中心到頸部）長度的一般值（公尺），把比例單位換成公分、公尺／秒顯示 */
export const TORSO_METERS = 0.5;

/** 這支桿個人的 carry／桿速比與擊球效率（模擬器紀錄＋影片對應數據） */
function personalRatios(club: string, simSessions: SimSession[], videoShots: ShotRecord[], excludeShotId: string) {
  const carry: number[] = [];
  const smash: number[] = [];
  const seen = new Set<string>();
  for (const session of simSessions) {
    if (session.club !== club) continue;
    for (const raw of activeShots(session)) {
      const s = withDerived(raw);
      seen.add(raw.id);
      if (s.clubSpeed && s.carry) carry.push(s.carry / s.clubSpeed);
      if (s.smash) smash.push(s.smash);
    }
  }
  for (const v of videoShots) {
    const l = v.simLink;
    if (v.id === excludeShotId || v.setup.club !== club || !l?.clubSpeed || (l.simShotId && seen.has(l.simShotId))) continue;
    if (l.carry) carry.push(l.carry / l.clubSpeed);
    if (l.ballSpeed) smash.push(l.ballSpeed / l.clubSpeed);
  }
  return { carry, smash };
}

export function estimateSpeed(
  shot: ShotRecord,
  videoShots: ShotRecord[],
  simSessions: SimSession[],
  profileDriverCarry?: string,
): SpeedEstimate | undefined {
  const hand = shot.metrics?.handSpeed;
  if (!hand) return undefined;
  const angle = shot.setup.cameraAngle;
  // 不拿這一球自己校正，這樣有實測時可以看出估得準不準
  const points = calibrationPoints(videoShots).filter((p) => p.cameraAngle === angle && p.shotId !== shot.id);
  const estimate: SpeedEstimate = {
    handSpeed: hand,
    cameraAngle: angle,
    calibrated: points.length,
    needed: MIN_POINTS,
    lowFrameRate: (shot.metrics?.downswingFrames ?? 0) < 8,
  };
  if (shot.simLink) {
    const { clubSpeed, ballSpeed, carry } = shot.simLink;
    estimate.actual = { clubSpeed, ballSpeed, carry };
  }
  const model = fitModel(points);
  const club = shot.setup.club;
  const factor = lengthFactor(club);
  const frameFactor = estimate.lowFrameRate ? 1.5 : 1;
  estimate.calibratedModel = !!model;
  let v: number;
  let err: number;
  if (model) {
    v = model.k * hand * factor;
    err = model.errorMph * frameFactor;
  } else {
    // 還沒校正：一般比例粗估誤差很大（約 ±20%），再用你自己的桿速資料拉回合理範圍
    const raw = GENERIC_K[angle] * hand * factor;
    let value = raw;
    let sd = raw * 0.12 * frameFactor;
    const speeds = personalClubSpeeds(club, simSessions, videoShots, shot.id);
    if (speeds.length >= 3) {
      const m = median(speeds);
      const spread = Math.max(3, (percentile(speeds, 0.8) - percentile(speeds, 0.2)) / 1.7);
      ({ value, sd } = blend(raw, sd, m, spread));
      estimate.prior = { source: "sim", value: m, n: speeds.length };
    } else {
      const carry = PROFILE_CARRY.find(([re]) => re.test(profileDriverCarry ?? ""))?.[1];
      if (carry) {
        // 自估距離只是大概：一號木桿速 ≈ 距離 ÷ 2.25（業界常用的初步估算：距離 ≈ 桿速 × 2.25），其他桿依長度換算
        const m = (carry / 2.25) * factor;
        ({ value, sd } = blend(raw, sd, m, m * 0.1));
        estimate.prior = { source: "profile", value: m };
      }
    }
    v = value;
    err = Math.max(3, sd * 1.5);
  }
  // 合理上限：影片手速偶爾因偵測跳動而偏高
  const cap = MAX_DRIVER_MPH * factor;
  if (v > cap) {
    v = cap;
    estimate.capped = true;
  }
  estimate.clubSpeed = { value: v, lo: v - err, hi: Math.min(v + err, cap + 5 * factor) };

  const mine = personalRatios(shot.setup.club, simSessions, videoShots, shot.id);
  const g = generic(shot.setup.club);
  const personal = mine.carry.length >= 3;
  const carryRatios = personal ? mine.carry : [g.carryPerMph * 0.94, g.carryPerMph, g.carryPerMph * 1.06];
  const smashes = mine.smash.length >= 3 ? mine.smash : [g.smash * 0.96, g.smash, g.smash * 1.02];
  estimate.basis = { personal, n: mine.carry.length };
  estimate.ballSpeed = {
    value: v * median(smashes),
    lo: (v - err) * percentile(smashes, 0.2),
    hi: (v + err) * percentile(smashes, 0.8),
  };
  estimate.carry = {
    value: v * median(carryRatios),
    lo: (v - err) * percentile(carryRatios, 0.2),
    hi: (v + err) * percentile(carryRatios, 0.8),
  };
  return estimate;
}

/** 同一支球桿、有桿速數據的模擬器場次（新的在前）；不同球桿對應會讓校正失真 */
export function linkableSessions(club: string, simSessions: SimSession[]): SimSession[] {
  return simSessions
    .filter((s) => s.club === club && activeShots(s).some((shot) => shot.clubSpeed))
    .sort((a, b) => b.createdAt - a.createdAt);
}

function median(values: number[]): number {
  const s = values.slice().sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** 線性內插的百分位數 */
function percentile(values: number[], p: number): number {
  const s = values.slice().sort((a, b) => a - b);
  const pos = p * (s.length - 1);
  const i = Math.floor(pos);
  return i + 1 < s.length ? s[i] + (s[i + 1] - s[i]) * (pos - i) : s[i];
}
