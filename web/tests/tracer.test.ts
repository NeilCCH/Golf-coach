import { describe, expect, it } from "vitest";
import {
  contentRect, defaultTracer, flightShape, partialPath, tracerLanding, tracerPoints, tracerProgress, TRACE_SECONDS, type Tracer,
} from "../src/tracer/tracer";
import type { ShotRecord, ShotSetup } from "../src/types";

const setup = (over: Partial<ShotSetup> = {}): ShotSetup => ({ club: "7 號鐵", handedness: "right", cameraAngle: "downTheLine", goal: "", ...over });
const shot = (over: Partial<ShotRecord> = {}) => ({ setup: setup(), simLink: undefined, ...over }) as ShotRecord;
const base: Tracer = { ball: { x: 0.5, y: 0.85 }, curve: "straight", height: "mid" };

describe("ball-flight tracer", () => {
  it("starts at the ball, rises to an apex and lands below it", () => {
    const pts = tracerPoints(base, shot());
    expect(pts[0]).toEqual({ x: 0.5, y: 0.85 });
    const apex = Math.min(...pts.map((p) => p.y));
    const end = pts[pts.length - 1];
    expect(apex).toBeLessThan(0.45);
    expect(end.y).toBeGreaterThan(apex);
    expect(end.y).toBeLessThan(0.85);
    // 直球左右不動
    pts.forEach((p) => expect(p.x).toBeCloseTo(0.5, 6));
  });

  it("higher shots peak higher", () => {
    const top = (h: Tracer["height"]) => Math.min(...tracerPoints({ ...base, height: h }, shot()).map((p) => p.y));
    expect(top("high")).toBeLessThan(top("mid"));
    expect(top("mid")).toBeLessThan(top("low"));
  });

  it("a left curve starts right of where it ends and bends left", () => {
    const pts = tracerPoints({ ...base, curve: "left" }, shot());
    const end = pts[pts.length - 1];
    expect(end.x).toBeLessThan(0.5);
    // 越飛越彎：中段還在起點和落點連線的右邊
    const mid = pts[24];
    expect(mid.x).toBeGreaterThan(0.5 + (end.x - 0.5) * 0.5);
    const right = tracerPoints({ ...base, curve: "right" }, shot());
    expect(right[right.length - 1].x).toBeGreaterThan(0.5);
  });

  it("ends exactly on a dragged landing point", () => {
    const land = { x: 0.3, y: 0.3 };
    const pts = tracerPoints({ ...base, curve: "right", land }, shot());
    expect(pts[pts.length - 1].x).toBeCloseTo(0.3, 6);
    expect(pts[pts.length - 1].y).toBeCloseTo(0.3, 6);
    expect(tracerLanding({ ...base, land }, shot())).toEqual(land);
  });

  it("face-on flies toward the target side for each hand", () => {
    const r = tracerPoints(base, shot({ setup: setup({ cameraAngle: "faceOn" }) }));
    const l = tracerPoints(base, shot({ setup: setup({ cameraAngle: "faceOn", handedness: "left" }) }));
    expect(r[r.length - 1].x).toBeGreaterThan(0.9);
    expect(l[l.length - 1].x).toBeLessThan(0.1);
  });

  it("uses simulator direction, spin axis and height when asked", () => {
    const sim = { launchH: -4, spinAxis: 8, height: 120 } as ShotRecord["simLink"];
    const s = flightShape({ ...base, useSim: true }, sim, "7 號鐵");
    expect(s.start).toBeLessThan(0);
    expect(s.bend).toBeGreaterThan(0);
    expect(s.apex).toBeGreaterThan(flightShape(base, undefined, "7 號鐵").apex);
    // 沒勾就用手選的球路
    expect(flightShape(base, sim, "7 號鐵").bend).toBe(0);
    expect(defaultTracer(shot({ simLink: sim })).useSim).toBe(true);
    expect(defaultTracer(shot()).useSim).toBeUndefined();
  });

  it("draws from impact over TRACE_SECONDS of real time", () => {
    const s = { metrics: { phases: { impact: 2 } }, playbackSpeed: "realTime" } as unknown as ShotRecord;
    expect(tracerProgress(1.9, s)).toBe(0);
    expect(tracerProgress(2 + TRACE_SECONDS / 2, s)).toBeGreaterThan(0.5);
    expect(tracerProgress(2 + TRACE_SECONDS, s)).toBe(1);
    // 4 倍慢動作：影片秒數要 4 倍長才畫完
    const slow = { ...s, playbackSpeed: "slow4x" } as ShotRecord;
    expect(tracerProgress(2 + TRACE_SECONDS, slow)).toBeLessThan(1);
    expect(tracerProgress(2 + TRACE_SECONDS * 4, slow)).toBe(1);
    // 沒有擊球時間就整條顯示
    expect(tracerProgress(0, { playbackSpeed: "realTime" } as ShotRecord)).toBe(1);
  });

  it("slices the path and fits the video box", () => {
    const pts = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }];
    expect(partialPath(pts, 0)).toEqual([]);
    expect(partialPath(pts, 0.75)).toEqual([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1.5, y: 0 }]);
    expect(partialPath(pts, 1)).toBe(pts);
    // 直式影片放在橫的框裡：左右留黑邊
    expect(contentRect(400, 300, 1080, 1920)).toEqual({ x: (400 - 168.75) / 2, y: 0, w: 168.75, h: 300 });
  });
});
