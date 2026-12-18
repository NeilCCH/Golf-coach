import { describe, expect, it } from "vitest";
import {
  alignedTime, availablePoints, clampTime, compareRows, conditionDiffs, defaultPoint, frameStep, playbackRate, syncRange, timeLabel, videoTime,
  type Side,
} from "../src/practice/compare";
import type { PracticeBall } from "../src/practice/fiveBall";
import type { ShotRecord } from "../src/types";

function shot(id: string, extra: Partial<ShotRecord> = {}, phases: Record<string, number> = { address: 0.5, top: 1.4, impact: 1.7 }): ShotRecord {
  return {
    id,
    createdAt: new Date(2026, 11, 16, 9, 0).getTime(),
    source: "camera",
    setup: { club: "7 號鐵", handedness: "right", cameraAngle: "downTheLine", goal: "出球方向" },
    mimeType: "video/mp4",
    playbackSpeed: "realTime",
    recordedFrameRate: 60,
    metrics: { phases, validFrameRatio: 1, analyzedFrameCount: 60, issues: [] } as unknown as ShotRecord["metrics"],
    ...extra,
  };
}

describe("side-by-side: aligning two videos", () => {
  it("maps the same aligned moment to each video's own time", () => {
    const a: Side = { anchor: 1.7, duration: 3, scale: 1 };
    const b: Side = { anchor: 2.4, duration: 4, scale: 1 };
    expect(videoTime(a, 0)).toBe(1.7);
    expect(videoTime(b, 0)).toBe(2.4);
    expect(videoTime(a, -0.3)).toBeCloseTo(1.4);
    expect(videoTime(b, -0.3)).toBeCloseTo(2.1);
    expect(alignedTime(b, 2.1)).toBeCloseTo(-0.3);
  });

  it("a slowed-down file is converted to real time", () => {
    // 4 倍慢動作檔：真實 0.1 秒＝影片 0.4 秒
    const slow: Side = { anchor: 6, duration: 12, scale: 0.25 };
    expect(videoTime(slow, 0.1)).toBeCloseTo(6.4);
    expect(alignedTime(slow, 6.4)).toBeCloseTo(0.1);
    expect(playbackRate(0.25, slow)).toBe(1);
    expect(playbackRate(1, { anchor: 0, duration: 1, scale: 1 })).toBe(1);
    expect(playbackRate(0.01, { anchor: 0, duration: 1, scale: 1 })).toBe(0.0625);
  });

  it("the playable range is where both videos still have frames", () => {
    const a: Side = { anchor: 1.7, duration: 3, scale: 1 };
    const b: Side = { anchor: 0.8, duration: 4, scale: 1 };
    expect(syncRange(a, b)).toEqual({ min: -0.8, max: expect.closeTo(1.3) });
    expect(clampTime(5, syncRange(a, b))).toBeCloseTo(1.3);
    expect(clampTime(-5, syncRange(a, b))).toBeCloseTo(-0.8);
  });

  it("only offers alignment points both shots have, defaulting to impact", () => {
    const a = shot("a");
    const b = shot("b", {}, { top: 1.2 });
    expect(availablePoints(a, b)).toEqual(["top", "manual"]);
    expect(defaultPoint(a, b)).toBe("top");
    expect(defaultPoint(a, shot("c"))).toBe("impact");
    expect(defaultPoint(a, shot("d", {}, {}))).toBe("manual");
  });

  it("steps one frame of the finer video, in real seconds", () => {
    expect(frameStep(shot("a"), shot("b", { recordedFrameRate: 240 }))).toBeCloseTo(1 / 240);
    // 4 倍慢動作檔以 30 fps 播放：一格＝真實 1/120 秒
    expect(frameStep(shot("a"), shot("b", { playbackSpeed: "slow4x", recordedFrameRate: 30 }))).toBeCloseTo(1 / 120);
  });

  it("labels the time relative to the chosen point", () => {
    expect(timeLabel(0, "impact")).toBe("擊球");
    expect(timeLabel(-0.32, "impact")).toBe("擊球前 0.32 秒");
    expect(timeLabel(0.1, "manual")).toBe("對齊點後 0.10 秒");
  });
});

describe("side-by-side: what differs between the two balls", () => {
  it("lists conditions that are not the same", () => {
    const a = shot("a");
    const b = shot("b", {
      createdAt: new Date(2026, 11, 10, 9).getTime(),
      setup: { club: "7 號鐵", handedness: "right", cameraAngle: "faceOn", goal: "擊球距離" },
      recordedFrameRate: 240,
    });
    const d = conditionDiffs(a, b);
    expect(d).toContain("日期：A 2026-12-16、B 2026-12-10");
    expect(d).toContain("機位：A 後方（沿目標線）、B 正面");
    expect(d).toContain("練習目標：A 出球方向、B 擊球距離");
    expect(d).toContain("錄影格數：A 60 fps、B 240 fps");
    expect(d.some((x) => x.startsWith("球桿"))).toBe(false);
    expect(conditionDiffs(a, shot("c"))).toEqual([]);
  });

  it("shows each number side by side with B minus A, and the ball flight", () => {
    const a = shot("a", { simLink: { ballSpeed: 112, spinAxis: 6, launchH: -2.5 } });
    const b = shot("b", { simLink: { ballSpeed: 115.5, spinAxis: -4, shotType: "Draw" } });
    const ballA: PracticeBall = { shot: a, ratio: 3.0, clubSpeed: 84, speedMeasured: true, carry: 148, launchH: -2.5 };
    const ballB: PracticeBall = { shot: b, ratio: 2.6, clubSpeed: 84, speedMeasured: true, carry: 155, launchH: 1 };
    const rows = compareRows(
      { shot: a, ball: ballA, tempo: { backswing: 0.9, downswing: 0.3, ratio: 3, source: "video" } },
      { shot: b, ball: ballB, tempo: { backswing: 0.78, downswing: 0.3, ratio: 2.6, source: "video" } },
    );
    const row = (label: string) => rows.find((r) => r.label === label);
    expect(row("上桿")).toEqual({ label: "上桿", a: "0.90 秒", b: "0.78 秒", diff: "-0.12 秒" });
    expect(row("下桿")?.diff).toBe("相同");
    expect(row("節奏")).toEqual({ label: "節奏", a: "3.0 : 1", b: "2.6 : 1", diff: "-0.4" });
    expect(row("桿頭速度")?.diff).toBe("相同");
    expect(row("球速")?.diff).toBe("+3.5 mph");
    expect(row("Carry")?.diff).toBe("+7 碼");
    expect(row("出球方向")).toMatchObject({ a: "2.5° L", b: "1.0° R", diff: "+3.5°" });
    expect(row("球路")).toEqual({ label: "球路", a: "Pull Fade", b: "Draw" });
  });

  it("leaves the difference blank when only one ball has the number, and skips rows neither has", () => {
    const a = shot("a");
    const b = shot("b");
    const rows = compareRows(
      { shot: a, ball: { shot: a, ratio: 3, clubSpeed: 80, speedMeasured: false } },
      { shot: b, ball: { shot: b, ratio: 2.9 } },
    );
    expect(rows.find((r) => r.label === "桿頭速度（含影片估計）")).toEqual({ label: "桿頭速度（含影片估計）", a: "80 mph", b: "—", diff: undefined });
    expect(rows.some((r) => r.label === "Carry" || r.label === "球路")).toBe(false);
  });
});
