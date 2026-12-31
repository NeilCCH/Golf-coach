import { describe, expect, it } from "vitest";
import { ballFrameTimes, findBall, type GrayFrame } from "../src/tracer/findBall";
import type { ShotRecord } from "../src/types";

const W = 240, H = 426;
function scene(opts: { ball?: boolean; shoeX: number; leg?: boolean }): GrayFrame {
  const data = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let v = y < H * 0.5 ? 200 : 110; // 天空、地面
    if (x > W * 0.25 && x < W * 0.33 && y > H * 0.35 && y < H * 0.82) v = opts.leg === false ? v : 30; // 褲管
    if (Math.hypot((x - opts.shoeX * W) / 1.8, y - H * 0.84) < 12) v = 225; // 白鞋
    if (opts.ball && Math.hypot(x - W * 0.72, y - H * 0.87) < 4) v = 215; // 球
    if (x % 37 === 0 && y > H * 0.9) v = 160; // 地上的亮紋
    data[y * W + x] = v;
  }
  return { width: W, height: H, data };
}

describe("auto ball finder", () => {
  it("finds the ball that sits still and then leaves, not the shoes", () => {
    const g = findBall(scene({ ball: true, shoeX: 0.3 }), scene({ ball: true, shoeX: 0.3 }), scene({ shoeX: 0.36 }));
    expect(g).toBeDefined();
    expect(g!.x).toBeCloseTo(0.72, 1);
    expect(g!.y).toBeCloseTo(0.87, 1);
  });

  it("gives up when nothing disappears", () => {
    const s = scene({ ball: true, shoeX: 0.3 });
    expect(findBall(s, s, s)).toBeUndefined();
    expect(findBall(scene({ shoeX: 0.3 }), scene({ shoeX: 0.3 }), scene({ shoeX: 0.36 }))).toBeUndefined();
  });

  it("picks frames before and after impact in video time", () => {
    const shot = { playbackSpeed: "realTime", metrics: { phases: { address: 5.8, impact: 6.9 } } } as unknown as ShotRecord;
    const [a, b, c] = ballFrameTimes(shot, 9.8)!;
    expect(a).toBeCloseTo(5.8);
    expect(b).toBeCloseTo(6.8);
    expect(c).toBeCloseTo(7.2);
    const slow = { ...shot, playbackSpeed: "slow4x" } as ShotRecord;
    expect(ballFrameTimes(slow, 20)![2]).toBeCloseTo(6.9 + 1.2);
    expect(ballFrameTimes({ playbackSpeed: "realTime" } as ShotRecord, 9)).toBeUndefined();
  });
});
