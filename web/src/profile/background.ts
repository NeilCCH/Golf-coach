import type { PlayerBackground } from "../sim/coach";
import type { SimSession } from "../sim/types";
import { settings } from "../storage/db";
import type { ShotRecord } from "../types";
import { computeInsights, insightLines } from "./insights";
import { profileLines } from "./types";

/** 交給 AI 教練的球友背景：自述＋累積數據側寫 */
export function playerBackground(
  simSessions: SimSession[],
  videoShots: ShotRecord[],
  /** 分析單一揮桿時，節奏另外以「你平常的節奏」處理，這裡就不放 */
  opts: { withTempo?: boolean } = {},
): PlayerBackground {
  const profile = settings.profile;
  return {
    profile: profileLines(profile),
    insights: insightLines(computeInsights(simSessions, videoShots, profile), { withTempo: opts.withTempo ?? true }),
  };
}
