import { describe, expect, it } from "vitest";
import { analyzeSwing } from "../src/analysis/swingAnalyzer";
import { calibrationPoints, estimateSpeed, fitModel, lengthFactor, MIN_POINTS } from "../src/speed/estimate";
import type { JointName, JointPoint, PoseFrame, ShotRecord, SimLink } from "../src/types";
import type { SimSession } from "../src/sim/types";

/** 手在下桿以固定速度移動的合成揮桿：頂點 1.4s → 擊球 1.7s */
function swing(speedScale = 1, fps = 60) {
  const frames: PoseFrame[] = [];
  for (let i = 0; i / fps <= 2.8; i++) {
    const t = i / fps;
    const d = 0.5 * speedScale;
    const y = t < 0.5 ? 0.3 : t < 1.4 ? 0.3 + (d * (t - 0.5)) / 0.9 : t < 1.7 ? 0.3 + d - (d * (t - 1.4)) / 0.3 : t < 2.3 ? 0.3 + (0.55 * (t - 1.7)) / 0.6 : 0.85;
    const joints: Partial<Record<JointName, JointPoint>> = {
      root: { x: 0.5, y: 0.2, confidence: 0.9 },
      neck: { x: 0.5, y: 0.45, confidence: 0.9 },
      nose: { x: 0.52, y: 0.5, confidence: 0.9 },
      leftWrist: { x: 0.52, y, confidence: 0.8 },
      rightWrist: { x: 0.54, y, confidence: 0.8 },
    };
    frames.push({ time: t, joints });
  }
  return { frames, aspectRatio: 1 };
}

function shot(id: string, club: string, handSpeed: number, simLink?: SimLink, downswingFrames = 18): ShotRecord {
  return {
    id,
    createdAt: 0,
    source: "camera",
    setup: { club, handedness: "right", cameraAngle: "faceOn", goal: "" },
    mimeType: "video/mp4",
    playbackSpeed: "realTime",
    metrics: { phases: {}, validFrameRatio: 1, analyzedFrameCount: 100, issues: [], handSpeed, downswingFrames },
    simLink,
  };
}

describe("hand speed", () => {
  it("measures peak downswing hand speed in torso lengths per second", () => {
    const m = analyzeSwing(swing());
    // 下桿 0.5 畫面高 / 0.3 秒 ≈ 1.67/秒；軀幹 0.25 → 約 6.7 軀幹長／秒
    expect(m.handSpeed!).toBeGreaterThan(5.5);
    expect(m.handSpeed!).toBeLessThan(7.5);
    expect(m.downswingFrames!).toBeGreaterThan(14);
  });

  it("is faster for a bigger, faster downswing", () => {
    expect(analyzeSwing(swing(1.2)).handSpeed!).toBeGreaterThan(analyzeSwing(swing(1)).handSpeed!);
  });

  it("uses real time for slowed video", () => {
    const real = analyzeSwing(swing());
    const slow = swing();
    slow.frames.forEach((f) => (f.time *= 4));
    expect(analyzeSwing(slow, 0.25).handSpeed!).toBeCloseTo(real.handSpeed!, 1);
  });
});

describe("speed estimate", () => {
  // 假設實際桿速 = 14 × 手速 × 長度係數
  const truth = (hand: number, club: string) => 14 * hand * lengthFactor(club);
  const calib = [6, 6.4, 6.8, 7.2, 7.6].map((h, i) =>
    shot(`c${i}`, "7 號鐵", h, { clubSpeed: Math.round(truth(h, "7 號鐵") * 10) / 10, carry: 140 }),
  );

  it("needs enough calibration shots", () => {
    const e = estimateSpeed(shot("x", "7 號鐵", 7), calib.slice(0, MIN_POINTS - 1), [])!;
    expect(e.calibrated).toBe(MIN_POINTS - 1);
    // 還沒校正：一般比例粗估，再往這支桿已知的模擬器桿速拉
    expect(e.calibratedModel).toBe(false);
    expect(e.prior?.source).toBe("sim");
    const c = e.clubSpeed!;
    const raw = 5.9 * 7 * lengthFactor("7 號鐵");
    const lo = Math.min(raw, e.prior!.value);
    const hi = Math.max(raw, e.prior!.value);
    expect(c.value).toBeGreaterThan(lo);
    expect(c.value).toBeLessThan(hi);
    expect(e.carry).toBeDefined();
  });

  it("only uses the same camera angle and skips the shot itself", () => {
    const other = calib.map((s) => ({ ...s, setup: { ...s.setup, cameraAngle: "downTheLine" as const } }));
    expect(estimateSpeed(shot("x", "7 號鐵", 7), other, [])!.calibrated).toBe(0);
    expect(estimateSpeed(calib[0], calib, [])!.calibrated).toBe(MIN_POINTS - 1);
  });

  it("estimates club speed, transferring between clubs by length", () => {
    const e = estimateSpeed(shot("x", "1 號木", 7), calib, [])!;
    expect(e.calibratedModel).toBe(true);
    expect(e.clubSpeed!.value).toBeCloseTo(truth(7, "1 號木"), 0);
    expect(e.clubSpeed!.lo).toBeLessThan(e.clubSpeed!.value);
    // 沒有 1 號木的模擬器數據：用一般值
    expect(e.basis!.personal).toBe(false);
    expect(e.carry!.value).toBeCloseTo(e.clubSpeed!.value * 2.25, 0);
  });

  it("uses personal carry ratio from simulator sessions", () => {
    const session: SimSession = {
      id: "s", createdAt: 0, club: "1 號木", handedness: "right", device: "", note: "",
      shots: [
        { id: "a", clubSpeed: 100, ballSpeed: 140, carry: 200 },
        { id: "b", clubSpeed: 100, ballSpeed: 142, carry: 205 },
        { id: "c", clubSpeed: 100, ballSpeed: 141, carry: 210 },
        { id: "d", clubSpeed: 100, carry: 300, excluded: true },
      ],
    };
    const e = estimateSpeed(shot("x", "1 號木", 7), calib, [session])!;
    expect(e.basis).toEqual({ personal: true, n: 3 });
    expect(e.carry!.value / e.clubSpeed!.value).toBeCloseTo(2.05, 2);
    expect(e.ballSpeed!.value / e.clubSpeed!.value).toBeCloseTo(1.41, 2);
  });

  it("widens the range when the downswing has few frames", () => {
    const a = estimateSpeed(shot("x", "7 號鐵", 7), calib, [])!;
    const b = estimateSpeed(shot("y", "7 號鐵", 7, undefined, 4), calib, [])!;
    expect(b.lowFrameRate).toBe(true);
    expect(b.clubSpeed!.hi - b.clubSpeed!.lo).toBeGreaterThan(a.clubSpeed!.hi - a.clubSpeed!.lo);
  });

  it("fits a robust ratio and reports error", () => {
    const pts = calibrationPoints(calib);
    const model = fitModel(pts)!;
    expect(model.k).toBeCloseTo(14, 0);
    expect(model.errorMph).toBeGreaterThanOrEqual(2);
  });
});

describe("simLinkLines", () => {
  it("lists every filled simulator field for the coach", async () => {
    const { simLinkLines } = await import("../src/speed/simLink");
    expect(simLinkLines(undefined)).toEqual([]);
    const [line] = simLinkLines({ clubSpeed: 96, ballSpeed: 138, launchH: -2.5, carry: 214, shotType: "Draw" });
    expect(line).toContain("96.0 mph");
    expect(line).toContain("擊球效率 Smash 1.44");
    expect(line).toContain("2.5° L");
    expect(line).toContain("球路 Draw");
  });
});

describe("club lengths for woods and hybrids", () => {
  it("orders fairway woods and hybrids between driver and irons", async () => {
    const { clubLength } = await import("../src/speed/estimate");
    const names = ["1 號木", "3 號木", "5 號木", "7 號木", "9 號木", "3 號小雞腿", "5 號小雞腿", "3 號鐵", "7 號鐵"];
    const lengths = names.map(clubLength);
    for (let i = 1; i < lengths.length; i++) expect(lengths[i]).toBeLessThan(lengths[i - 1]);
    expect(clubLength("混血桿")).toBe(40.5);
  });
});

describe("uncalibrated estimate stays realistic", () => {
  const base = (hand: number): ShotRecord => ({
    id: "x", createdAt: 0, source: "camera", mimeType: "video/mp4", playbackSpeed: "realTime",
    setup: { club: "1 號木", handedness: "right", cameraAngle: "faceOn", goal: "" },
    metrics: { phases: {}, validFrameRatio: 1, analyzedFrameCount: 100, issues: [], handSpeed: hand, downswingFrames: 20 },
  } as ShotRecord);

  it("caps an implausibly fast video at the driver limit", () => {
    const e = estimateSpeed(base(40), [], [])!;
    expect(e.clubSpeed!.value).toBeLessThanOrEqual(125);
    expect(e.capped).toBe(true);
  });

  it("pulls a rough estimate toward the player's own simulator speeds", () => {
    const sim: SimSession = {
      id: "s", createdAt: 0, club: "1 號木", handedness: "right", device: "", note: "",
      shots: [98, 100, 101, 99, 102].map((c, i) => ({ id: `${i}`, clubSpeed: c })),
    } as SimSession;
    const e = estimateSpeed(base(22), [], [sim])!; // 一般比例約 130 mph
    expect(e.prior?.source).toBe("sim");
    expect(e.clubSpeed!.value).toBeGreaterThan(95);
    expect(e.clubSpeed!.value).toBeLessThan(108);
  });

  it("uses the self-estimated driver carry when there is no simulator data", () => {
    const e = estimateSpeed(base(22), [], [], "200–220 碼")!;
    expect(e.prior?.source).toBe("profile");
    expect(e.clubSpeed!.value).toBeLessThan(110);
  });
});
