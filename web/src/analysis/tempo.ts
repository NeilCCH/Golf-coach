import { cameraAngleLabel, hasCurrentTempo, type CameraAngle, type DeviceTempo, type ShotRecord, type SwingMetrics } from "../types";
import { clubOrder } from "../clubs";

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

/** 差距超過這個比例就明講 */
export const TEMPO_GAP = 0.15;
/** 歷史平均至少要幾支影片才給教練看 */
export const MIN_HISTORY = 3;

const gap = (a: number, b: number) => Math.abs(a - b) / b;
const s2 = (v: number) => v.toFixed(2);

/**
 * 寫在「這一球」數據旁邊的節奏來源。優先序：自填設備 > 依設備校正的影片 > 本支影片原始量測。
 * 同一球的設備數據和影片量測差很多時，明講影片偵測可能有誤。
 */
export function shotTempoLines(shot: ShotRecord, tempo: EffectiveTempo | undefined): string[] {
  if (!tempo) return [];
  if (tempo.source === "device") {
    const lines = ["節奏來源：使用者自填的設備數據（這一球，以此為準）"];
    const m = shot.metrics;
    if (m && hasCurrentTempo(m) && m.backswingSeconds && m.downswingSeconds) {
      const videoRatio = m.backswingSeconds / m.downswingSeconds;
      if (gap(m.backswingSeconds, tempo.backswing) > TEMPO_GAP || gap(videoRatio, tempo.ratio) > TEMPO_GAP) {
        lines.push(
          `注意：這一球的設備數據和影片量測差距超過 ${TEMPO_GAP * 100}%（影片量到上桿 ${s2(m.backswingSeconds)} 秒、下桿 ${s2(m.downswingSeconds)} 秒，${videoRatio.toFixed(1)} : 1），影片偵測可能有誤，請以設備數據為準。`,
        );
      }
    }
    return lines;
  }
  if (tempo.source === "corrected") return [`節奏來源：本支影片量測，已依 ${tempo.pairs} 球自填設備數據校正`];
  return ["節奏來源：本支影片量測"];
}

export interface TempoHistory {
  n: number;
  backswing: number;
  downswing: number;
  ratio: number;
  cameraAngle?: CameraAngle;
  /** 每支桿幾支影片，依球袋順序 */
  clubs: [string, number][];
}

/**
 * 能算進歷史平均的影片節奏：有自填設備數據就用設備值；
 * 否則只收目前分析方法、沒有「慢動作／節奏不可靠」提醒的影片。舊方法算的秒數不收。
 */
export function historyTempo(shot: ShotRecord, videoShots: ShotRecord[]): EffectiveTempo | undefined {
  if (validDeviceTempo(shot.deviceTempo)) return effectiveTempo(shot, videoShots);
  const m = shot.metrics;
  if (!m || !hasCurrentTempo(m) || !m.backswingSeconds || !m.downswingSeconds || m.issues.some(isTempoIssue)) return undefined;
  return effectiveTempo(shot, videoShots);
}

/** 同機位的歷史影片節奏平均（不含正在看的這一支） */
export function tempoHistory(
  videoShots: ShotRecord[],
  opts: { excludeId?: string; cameraAngle?: CameraAngle } = {},
): TempoHistory | undefined {
  const used = videoShots
    .filter((s) => s.id !== opts.excludeId && (!opts.cameraAngle || s.setup.cameraAngle === opts.cameraAngle))
    .map((s) => ({ shot: s, tempo: historyTempo(s, videoShots) }))
    .filter((v): v is { shot: ShotRecord; tempo: EffectiveTempo } => !!v.tempo);
  if (used.length === 0) return undefined;
  const backswing = used.reduce((a, v) => a + v.tempo.backswing, 0) / used.length;
  const downswing = used.reduce((a, v) => a + v.tempo.downswing, 0) / used.length;
  const counts = new Map<string, number>();
  for (const v of used) counts.set(v.shot.setup.club, (counts.get(v.shot.setup.club) ?? 0) + 1);
  return {
    n: used.length,
    backswing,
    downswing,
    ratio: backswing / downswing,
    cameraAngle: opts.cameraAngle,
    clubs: [...counts.entries()].sort((a, b) => clubOrder(a[0]) - clubOrder(b[0])),
  };
}

/** 「4 支：1 號木 3、7 號木 1」 */
export function historySummary(h: TempoHistory): string {
  const angle = h.cameraAngle ? `${cameraAngleLabel[h.cameraAngle]}機位 ` : "";
  return `${angle}${h.n} 支（${h.clubs.map(([c, n]) => `${c} ${n}`).join("、")}）`;
}

/**
 * 放在球友背景的「你平常的節奏」：只用來比較快慢，不是這一球的數據。
 * 至少 MIN_HISTORY 支同機位影片才給；這一球的節奏比和平常差超過 15% 時說出來。
 */
export function tempoHistoryLines(shot: ShotRecord, tempo: EffectiveTempo | undefined, videoShots: ShotRecord[]): string[] {
  const h = tempoHistory(videoShots, { excludeId: shot.id, cameraAngle: shot.setup.cameraAngle });
  if (!h || h.n < MIN_HISTORY) return [];
  const lines = [
    `你平常的節奏（歷史影片平均，僅供比較快慢，不是這一球）：${historySummary(h)}，上桿 ${s2(h.backswing)} 秒／下桿 ${s2(h.downswing)} 秒，${h.ratio.toFixed(1)} : 1`,
  ];
  if (tempo && gap(tempo.ratio, h.ratio) > TEMPO_GAP) {
    lines.push(
      `這一球的節奏比 ${tempo.ratio.toFixed(1)} : 1，比平常的 ${h.ratio.toFixed(1)} : 1 ${tempo.ratio < h.ratio ? "低" : "高"}超過 ${TEMPO_GAP * 100}%（${tempo.ratio < h.ratio ? "轉換比平常急" : "上桿相對比平常慢"}）。`,
    );
  }
  return lines;
}

/** 用舊方法分析、節奏秒數不可靠的影片（需要重新分析） */
export function staleTempoShots(videoShots: ShotRecord[]): ShotRecord[] {
  return videoShots.filter((s) => s.metrics && !hasCurrentTempo(s.metrics));
}

function median(values: number[]): number {
  const s = values.slice().sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
