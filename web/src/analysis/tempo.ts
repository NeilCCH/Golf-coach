import { hasCurrentTempo, type DeviceTempo, type ShotRecord, type SwingMetrics } from "../types";

/**
 * 自填設備數據（手錶、感測器等量到的上桿／下桿秒數）比影片準：
 * - 有自填數據的影片，節奏直接用它。
 * - 累積 MIN_PAIRS 球「影片＋設備」後，算出影片固定差多少，自動校正其他影片的節奏。
 */
export const MIN_PAIRS = 3;

export interface TempoCorrection {
  /** 設備 − 影片（秒），中位數 */
  backswing: number;
  downswing: number;
  n: number;
}

export interface EffectiveTempo {
  backswing: number;
  downswing: number;
  ratio: number;
  source: "device" | "corrected" | "video";
  /** 校正用了幾球 */
  pairs?: number;
}

export function validDeviceTempo(t: DeviceTempo | undefined): t is DeviceTempo {
  return !!t && t.backswing > 0 && t.downswing > 0;
}

/** 用目前分析方法、同時有影片節奏和自填設備節奏的球，算出影片的固定差 */
export function tempoCorrection(videoShots: ShotRecord[], excludeShotId?: string): TempoCorrection | undefined {
  const pairs = videoShots.filter(
    (s) =>
      s.id !== excludeShotId &&
      validDeviceTempo(s.deviceTempo) &&
      s.metrics?.backswingSeconds !== undefined &&
      s.metrics.downswingSeconds !== undefined &&
      hasCurrentTempo(s.metrics),
  );
  if (pairs.length < MIN_PAIRS) return undefined;
  return {
    backswing: median(pairs.map((s) => s.deviceTempo!.backswing - s.metrics!.backswingSeconds!)),
    downswing: median(pairs.map((s) => s.deviceTempo!.downswing - s.metrics!.downswingSeconds!)),
    n: pairs.length,
  };
}

/** 這一球最可信的節奏：自填設備 → 依設備校正的影片 → 影片 */
export function effectiveTempo(shot: ShotRecord, videoShots: ShotRecord[]): EffectiveTempo | undefined {
  if (validDeviceTempo(shot.deviceTempo)) {
    const { backswing, downswing } = shot.deviceTempo;
    return { backswing, downswing, ratio: backswing / downswing, source: "device" };
  }
  const m = shot.metrics;
  if (m?.backswingSeconds === undefined || m.downswingSeconds === undefined) return undefined;
  const c = hasCurrentTempo(m) ? tempoCorrection(videoShots, shot.id) : undefined;
  if (c) {
    const backswing = m.backswingSeconds + c.backswing;
    const downswing = m.downswingSeconds + c.downswing;
    if (backswing > 0 && downswing > 0) {
      return { backswing, downswing, ratio: backswing / downswing, source: "corrected", pairs: c.n };
    }
  }
  return { backswing: m.backswingSeconds, downswing: m.downswingSeconds, ratio: m.tempoRatio ?? m.backswingSeconds / m.downswingSeconds, source: "video" };
}

/** 給教練用的數據：節奏換成最可信的那一組 */
/** 只跟影片節奏秒數有關的提醒（慢動作、節奏判斷不可靠）；有自填設備數據時就不需要 */
export function isTempoIssue(issue: string): boolean {
  return issue.includes("節奏秒數") || issue.includes("揮桿秒數");
}

/** 有自填設備數據時以它為準，影片量到的節奏秒數和相關提醒都拿掉 */
export function withEffectiveTempo(metrics: SwingMetrics, tempo: EffectiveTempo | undefined): SwingMetrics {
  if (!tempo || tempo.source === "video") return metrics;
  const issues = tempo.source === "device" ? metrics.issues.filter((i) => !isTempoIssue(i)) : metrics.issues;
  return { ...metrics, backswingSeconds: tempo.backswing, downswingSeconds: tempo.downswing, tempoRatio: tempo.ratio, issues };
}

export function tempoSourceLine(tempo: EffectiveTempo | undefined): string[] {
  if (!tempo || tempo.source === "video") return [];
  return [
    tempo.source === "device"
      ? "節奏數據來源：使用者自填的設備數據（以此為準，不使用影片量到的節奏）"
      : `節奏數據來源：影片量測，已依 ${tempo.pairs} 球自填設備數據校正`,
  ];
}

function median(values: number[]): number {
  const s = values.slice().sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
