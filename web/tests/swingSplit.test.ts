import { describe, expect, it } from "vitest";
import { CLIP_AFTER, CLIP_BEFORE, findSwings, handHeight } from "../src/analysis/swingSplit";
import type { PoseFrame } from "../src/types";

/** 一段雙手高度的變化：[真實秒數, 起點高度, 終點高度] */
type Seg = [number, number, number];

const ROOT = 0.4;
const NECK = 0.7;

function frameAt(time: number, h: number | undefined): PoseFrame {
  if (h === undefined) return { time, joints: {} };
  const y = ROOT + h * (NECK - ROOT);
  const p = (yy: number) => ({ x: 0.5, y: yy, confidence: 0.9 });
  return { time, joints: { neck: p(NECK), root: p(ROOT), leftWrist: p(y), rightWrist: p(y) } };
}

/** 依時間軸產生畫格；scale＝真實秒數÷影片秒數 */
function timeline(segs: Seg[], fps = 8, scale = 1): { frames: PoseFrame[]; duration: number } {
  const frames: PoseFrame[] = [];
  let t0 = 0;
  for (const [len, from, to] of segs) {
    const count = Math.max(1, Math.round(len * fps));
    for (let k = 0; k < count; k++) {
      const real = t0 + (k / count) * len;
      frames.push(frameAt(real / scale, from + ((to - from) * k) / count));
    }
    t0 += len;
  }
  return { frames, duration: t0 / scale };
}

/** 一次完整揮桿：準備靜止 → 上桿 → 快速下桿 → 收桿舉高 → 慢慢放下 → 走開 */
const swing: Seg[] = [
  [1.5, -0.3, -0.28],
  [0.9, -0.3, 1.2],
  [0.3, 1.2, -0.3],
  [0.4, -0.3, 1.1],
  [1.5, 1.1, 1.0],
  [2.0, 1.0, -0.3],
  [3.0, -0.3, -0.3],
];

describe("auto split: finding swings", () => {
  it("reads hand height relative to the body", () => {
    expect(handHeight(frameAt(0, 1))).toBeCloseTo(1);
    expect(handHeight(frameAt(0, -0.5))).toBeCloseTo(-0.5);
    expect(handHeight({ time: 0, joints: {} })).toBeUndefined();
  });

  it("finds each swing and ignores the finish", () => {
    const { frames, duration } = timeline([...swing, ...swing, ...swing]);
    const found = findSwings(frames, duration);
    expect(found).toHaveLength(3);
    const len = swing.reduce((a, s) => a + s[0], 0);
    found.forEach((s, k) => {
      // 擊球在每段的 1.5 + 0.9 + 0.3 秒附近
      expect(Math.abs(s.impact - (k * len + 2.7))).toBeLessThan(0.3);
      expect(s.top).toBeLessThan(s.impact);
      expect(s.address).toBeLessThan(s.top);
      expect(s.start).toBeLessThanOrEqual(s.address);
      expect(s.end).toBeGreaterThan(s.impact);
    });
    // 片段不重疊
    for (let k = 1; k < found.length; k++) expect(found[k].start).toBeGreaterThanOrEqual(found[k - 1].end);
  });

  it("uses 3 s before and 2 s after impact when there is room", () => {
    const { frames, duration } = timeline([[3, -0.3, -0.3], ...swing]);
    const [s] = findSwings(frames, duration);
    expect(s.impact - s.start).toBeCloseTo(CLIP_BEFORE, 0);
    expect(s.end - s.impact).toBeCloseTo(CLIP_AFTER, 0);
  });

  it("ignores waggles and slow arm raises", () => {
    const { frames, duration } = timeline([
      [2, -0.3, -0.3],
      [0.5, -0.3, 0.3],
      [0.5, 0.3, -0.3],
      [1, -0.3, -0.3],
      [1.5, -0.3, 1.0],
      [3, 1.0, -0.3],
      [2, -0.3, -0.3],
    ]);
    expect(findSwings(frames, duration)).toEqual([]);
  });

  it("works on a slow-motion file", () => {
    const { frames, duration } = timeline([...swing, ...swing], 8, 0.25);
    const found = findSwings(frames, duration, 0.25);
    expect(found).toHaveLength(2);
    // 影片秒數是真實秒數的 4 倍
    expect(Math.abs(found[0].impact - 2.7 * 4)).toBeLessThan(1.2);
  });

  it("keeps hands that leave the top of the frame", () => {
    const { frames, duration } = timeline(swing);
    // 頂點附近幾格看不到手
    const holed = frames.map((f, k) => (k >= 17 && k <= 19 ? { time: f.time, joints: { neck: f.joints.neck, root: f.joints.root } } : f));
    expect(findSwings(holed, duration)).toHaveLength(1);
  });
});

describe("auto split: clip records", () => {
  it("makes one record per swing that points at the long video", async () => {
    const { clipsFor } = await import("../src/ui/SplitPanel");
    const long = {
      id: "long", createdAt: 1_000_000, source: "library", mimeType: "video/mp4", playbackSpeed: "realTime", recordedFrameRate: 60,
      setup: { club: "7 號鐵", handedness: "right", cameraAngle: "downTheLine", goal: "" },
      metrics: { phases: {}, validFrameRatio: 1, analyzedFrameCount: 1, issues: [] },
    } as unknown as import("../src/types").ShotRecord;
    let k = 0;
    const clips = clipsFor(long, [
      { address: 2, top: 3, impact: 3.3, start: 0.3, end: 5.3 },
      { address: 12, top: 13, impact: 13.3, start: 10.3, end: 15.3 },
    ], () => `c${++k}`);
    expect(clips.map((c) => c.id)).toEqual(["c1", "c2"]);
    expect(clips[1].clip).toEqual({ sourceId: "long", start: 10.3, end: 15.3 });
    expect(clips[1].createdAt).toBe(1_000_000 + 10_300);
    // 長影片的分析結果不帶到單球
    expect(clips[0].metrics).toBeUndefined();
    expect(clips[0].recordedFrameRate).toBe(60);
  });
});
