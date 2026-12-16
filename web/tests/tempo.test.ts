import { describe, expect, it } from "vitest";
import { effectiveTempo, shotTempoLines, staleTempoShots, tempoCorrection, tempoHistory, tempoHistoryLines, withEffectiveTempo } from "../src/analysis/tempo";
import { buildContext } from "../src/coach/prompt";
import { ANALYZER_VERSION, TEMPO_ANALYZER_VERSION, type DeviceTempo, type ShotRecord } from "../src/types";

function shot(id: string, back: number, down: number, device?: DeviceTempo, version = ANALYZER_VERSION): ShotRecord {
  return {
    id,
    createdAt: 0,
    source: "camera",
    setup: { club: "7 號鐵", handedness: "right", cameraAngle: "downTheLine", goal: "" },
    mimeType: "video/mp4",
    playbackSpeed: "realTime",
    metrics: { phases: {}, backswingSeconds: back, downswingSeconds: down, tempoRatio: back / down, validFrameRatio: 1, analyzedFrameCount: 100, issues: [], analyzerVersion: version },
    deviceTempo: device,
  };
}

// 影片上桿固定少算 0.2 秒、下桿多算 0.02 秒
const paired = [0.7, 0.75, 0.8].map((b, i) => shot(`p${i}`, b, 0.36, { backswing: b + 0.2, downswing: 0.34 }));

describe("device tempo", () => {
  it("uses the self-entered device numbers first", () => {
    const t = effectiveTempo(shot("x", 0.63, 0.3, { backswing: 0.93, downswing: 0.34 }), [])!;
    expect(t.source).toBe("device");
    expect(t.ratio).toBeCloseTo(0.93 / 0.34, 6);
  });

  it("falls back to video when there are too few pairs", () => {
    const t = effectiveTempo(shot("x", 0.63, 0.3), paired.slice(0, 2))!;
    expect(t.source).toBe("video");
    expect(t.backswing).toBe(0.63);
  });

  it("corrects video by the median difference after enough pairs", () => {
    const c = tempoCorrection(paired)!;
    expect(c.n).toBe(3);
    expect(c.backswing).toBeCloseTo(0.2, 6);
    expect(c.downswing).toBeCloseTo(-0.02, 6);
    const t = effectiveTempo(shot("x", 0.63, 0.3), paired)!;
    expect(t.source).toBe("corrected");
    expect(t.backswing).toBeCloseTo(0.83, 6);
    expect(t.downswing).toBeCloseTo(0.28, 6);
    expect(shotTempoLines(shot("x", 0.63, 0.3), t)[0]).toContain("3 球");
  });

  it("ignores pairs analyzed with an older method", () => {
    const old = paired.map((s) => ({ ...s, metrics: { ...s.metrics!, analyzerVersion: TEMPO_ANALYZER_VERSION - 1 } }));
    expect(tempoCorrection(old)).toBeUndefined();
  });

  it("drops video tempo warnings when device data exists", () => {
    const s = shot("x", 0.63, 0.3, { backswing: 0.93, downswing: 0.34 });
    s.metrics!.issues = ["這支影片的上桿頂點或擊球時間點判斷不可靠，節奏秒數先不顯示。", "上桿頂點時手部接近或超出畫面邊緣。"];
    const m = withEffectiveTempo(s.metrics!, effectiveTempo(s, []));
    expect(m.issues).toEqual(["上桿頂點時手部接近或超出畫面邊緣。"]);
    expect(m.downswingSeconds).toBe(0.34);
  });

  it("feeds the coach the best tempo", () => {
    const s = shot("x", 0.63, 0.3, { backswing: 0.93, downswing: 0.34 });
    const m = withEffectiveTempo(s.metrics!, effectiveTempo(s, []));
    expect(m.backswingSeconds).toBe(0.93);
    expect(m.tempoRatio).toBeCloseTo(2.74, 2);
    const v = shot("y", 0.63, 0.3);
    expect(withEffectiveTempo(v.metrics!, effectiveTempo(v, []))).toBe(v.metrics);
  });
});

// Muse 規格的驗收情境（2026-12-16 實測：本人約 0.89／0.31 秒，舊的歷史平均約 0.62／0.31 秒）
describe("tempo sources in the coach prompt", () => {
  const history = (club: string, back: number, down: number, id: string, version = ANALYZER_VERSION) => {
    const s = shot(id, back, down, undefined, version);
    s.setup = { ...s.setup, club };
    return s;
  };
  const fastHistory = [history("1 號木", 0.62, 0.31, "h1"), history("1 號木", 0.6, 0.3, "h2"), history("7 號木", 0.64, 0.32, "h3")];

  const prompt = (s: ShotRecord, videos: ShotRecord[]) => {
    const t = effectiveTempo(s, videos);
    return buildContext(s.setup, withEffectiveTempo(s.metrics!, t), "realTime", 0, tempoHistoryLines(s, t, videos), shotTempoLines(s, t));
  };

  it("device 0.89/0.31 wins; history appears only as reference, never as device data", () => {
    const s = shot("x", 0.88, 0.32, { backswing: 0.89, downswing: 0.31 });
    const text = prompt(s, [s, ...fastHistory]);
    expect(text).toMatch(/這一球的上桿時間：0\.89 秒；下桿時間：0\.31 秒；節奏比：2\.9 : 1/);
    expect(text).toContain("節奏來源：使用者自填的設備數據（這一球，以此為準）");
    const historyLine = text.split("\n").find((l) => l.includes("歷史影片平均"))!;
    expect(historyLine).toContain("僅供比較快慢，不是這一球");
    expect(historyLine).not.toContain("設備數據");
    expect(historyLine).not.toContain("以此為準");
    // 背景區在這一球的節奏之後，且「以此為準」只出現在這一球旁邊
    expect(text.indexOf("以此為準")).toBeLessThan(text.indexOf("【球友背景"));
  });

  it("without device data uses this video's measurement; history stays background", () => {
    const s = shot("x", 0.88, 0.32);
    const text = prompt(s, [s, ...fastHistory]);
    expect(text).toContain("這一球的上桿時間：0.88 秒");
    expect(text).toContain("節奏來源：本支影片量測");
    expect(text).not.toContain("設備數據（這一球");
  });

  it("says so when this swing differs from the usual tempo by more than 15%", () => {
    const s = shot("x", 0.88, 0.32, { backswing: 0.89, downswing: 0.31 });
    expect(prompt(s, [s, ...fastHistory])).toMatch(/這一球的節奏比 2\.9 : 1，比平常的 2\.0 : 1 高超過 15%/);
  });

  it("flags a conflict when device and video disagree on the same swing", () => {
    const s = shot("x", 0.62, 0.31, { backswing: 0.89, downswing: 0.31 });
    expect(shotTempoLines(s, effectiveTempo(s, []))[1]).toContain("差距超過 15%");
    const close = shot("y", 0.88, 0.32, { backswing: 0.89, downswing: 0.31 });
    expect(shotTempoLines(close, effectiveTempo(close, []))).toHaveLength(1);
  });

  it("keeps old-method, slow-motion-flagged and other-angle videos out of the average", () => {
    const old = history("1 號木", 0.5, 0.3, "old", TEMPO_ANALYZER_VERSION - 1);
    const slow = history("1 號木", 0.5, 0.3, "slow");
    slow.metrics!.issues = ["影片的揮桿秒數偏長，可能是慢動作；節奏秒數先不顯示。"];
    const faceOn = history("1 號木", 0.5, 0.3, "face");
    faceOn.setup = { ...faceOn.setup, cameraAngle: "faceOn" };
    const h = tempoHistory([...fastHistory, old, slow, faceOn], { cameraAngle: "downTheLine" })!;
    expect(h.n).toBe(3);
    expect(h.clubs).toEqual([["1 號木", 2], ["7 號木", 1]]);
    expect(staleTempoShots([...fastHistory, old]).map((s) => s.id)).toEqual(["old"]);
  });

  it("uses device numbers for videos that have them, and needs 3 videos", () => {
    const withDevice = { ...history("1 號木", 0.6, 0.3, "d"), deviceTempo: { backswing: 0.9, downswing: 0.3 } };
    expect(tempoHistory([withDevice])!.backswing).toBeCloseTo(0.9, 6);
    const s = shot("x", 0.88, 0.32);
    expect(tempoHistoryLines(s, effectiveTempo(s, []), fastHistory.slice(0, 2))).toEqual([]);
  });
});
