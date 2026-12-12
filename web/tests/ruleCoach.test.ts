import { describe, expect, it } from "vitest";
import { ruleCoach } from "../src/coach/rules";
import { buildSharePrompt } from "../src/coach/share";
import { defaultSetup, type ShotSetup, type SwingMetrics } from "../src/types";

const good: SwingMetrics = {
  phases: { address: 0, takeaway: 0.5, top: 1.4, impact: 1.7, finish: 2.3 },
  backswingSeconds: 0.9,
  downswingSeconds: 0.3,
  tempoRatio: 3,
  torsoTiltAddress: 35,
  torsoTiltTop: 36,
  torsoTiltImpact: 33,
  headShiftX: 0.05,
  headShiftY: 0.02,
  hipShiftX: 0.02,
  hipShiftY: 0,
  validFrameRatio: 0.95,
  analyzedFrameCount: 170,
  issues: [],
};
const dtl: ShotSetup = { ...defaultSetup, cameraAngle: "downTheLine" };
const faceOn: ShotSetup = { ...defaultSetup, cameraAngle: "faceOn" };

describe("ruleCoach", () => {
  it("says the swing is in range when nothing stands out", () => {
    const f = ruleCoach(dtl, good);
    expect(f.headline).toContain("正常範圍");
    expect(f.needs_reshoot).toBe(false);
    expect(f.data_gaps).toEqual(["桿面角", "桿頭路徑", "擊球點"]);
  });

  it("asks for a reshoot when phases are unreliable", () => {
    const f = ruleCoach(dtl, { ...good, phases: { top: 1.4 }, issues: ["上桿頂點之後影片就結束了，找不到擊球畫格。"] });
    expect(f.needs_reshoot).toBe(true);
    expect(f.confidence).toBe("low");
  });

  it("flags a rushed downswing first", () => {
    const f = ruleCoach(dtl, { ...good, tempoRatio: 2, backswingSeconds: 0.6, downswingSeconds: 0.3, headShiftY: 0.2 });
    expect(f.headline).toContain("太急");
    expect(f.evidence.some((e) => e.includes("頭部抬高"))).toBe(true);
  });

  it("detects early extension from behind", () => {
    expect(ruleCoach(dtl, { ...good, torsoTiltImpact: 22 }).headline).toContain("提早起身");
    // 正面機位的軀幹角度是側傾，不套用這條
    expect(ruleCoach(faceOn, { ...good, torsoTiltImpact: 22 }).headline).toContain("正常範圍");
  });

  it("reads face-on head movement relative to the target for each hand", () => {
    expect(ruleCoach(faceOn, { ...good, headShiftX: 0.3 }).headline).toContain("往目標衝");
    expect(ruleCoach({ ...faceOn, handedness: "left" }, { ...good, headShiftX: -0.3 }).headline).toContain("往目標衝");
    expect(ruleCoach({ ...faceOn, handedness: "left" }, { ...good, headShiftX: 0.3 }).headline).not.toContain("往目標衝");
  });

  it("uses simulator data for what video cannot see", () => {
    const f = ruleCoach(dtl, good, { clubSpeed: 80, ballSpeed: 96, faceAngle: 3, clubPath: -4 });
    expect(f.headline).toContain("擊球點");
    expect(f.evidence.some((e) => e.includes("往右彎"))).toBe(true);
    expect(f.data_gaps).toEqual([]);
  });
});

describe("buildSharePrompt", () => {
  it("has instructions and the swing data, without API wording", () => {
    const text = buildSharePrompt(dtl, good, "realTime", 4, ["這一球的模擬器實測：桿頭速度 80 mph"]);
    expect(text).toContain("請你當我的高爾夫教練");
    expect(text).toContain("節奏比：3.0 : 1");
    expect(text).toContain("附上 4 張關鍵畫格");
    expect(text).toContain("80 mph");
    expect(text).not.toContain("confidence");
    expect(buildSharePrompt(dtl, good, "realTime", 0, [])).toContain("這次沒有附圖");
  });
});
