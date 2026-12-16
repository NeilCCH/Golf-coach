import { describe, expect, it } from "vitest";
import { effectiveTempo, tempoCorrection, tempoSourceLine, withEffectiveTempo } from "../src/analysis/tempo";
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
    expect(tempoSourceLine(t)[0]).toContain("3 球");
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
