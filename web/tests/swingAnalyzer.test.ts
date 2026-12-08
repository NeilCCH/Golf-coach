import { describe, expect, it } from "vitest";
import { analyzeSwing } from "../src/analysis/swingAnalyzer";
import { toJoints } from "../src/analysis/poseExtractor";
import { buildRequestBody, parseResponse, CoachError } from "../src/coach/client";
import { buildContext } from "../src/coach/prompt";
import { defaultSetup, hasSwing, type JointName, type JointPoint, type PoseFrame, type PoseSequence } from "../src/types";

/** 合成揮桿：準備 → 0.5s 起桿 → 1.4s 頂點 → 1.7s 擊球 → 2.3s 收桿 */
function syntheticSwing({ fps = 60, tiltDeg = 35, dropWristEvery = 0 } = {}): PoseSequence {
  const frames: PoseFrame[] = [];
  const tilt = (tiltDeg * Math.PI) / 180;
  for (let i = 0; i / fps <= 2.8; i++) {
    const t = i / fps;
    const handY =
      t < 0.5 ? 0.3 : t < 1.4 ? 0.3 + (0.5 * (t - 0.5)) / 0.9 : t < 1.7 ? 0.8 - (0.5 * (t - 1.4)) / 0.3 : t < 2.3 ? 0.3 + (0.55 * (t - 1.7)) / 0.6 : 0.85;
    const root: JointPoint = { x: 0.5, y: 0.45, confidence: 0.9 };
    const neck: JointPoint = { x: 0.5 + 0.2 * Math.sin(tilt), y: 0.45 + 0.2 * Math.cos(tilt), confidence: 0.9 };
    const joints: Partial<Record<JointName, JointPoint>> = { root, neck, nose: { x: neck.x + 0.02, y: neck.y + 0.03, confidence: 0.9 } };
    if (dropWristEvery === 0 || i % dropWristEvery !== 0) {
      joints.leftWrist = { x: 0.52, y: handY, confidence: 0.8 };
      joints.rightWrist = { x: 0.54, y: handY, confidence: 0.8 };
    }
    frames.push({ time: t, joints });
  }
  return { frames, aspectRatio: 1 };
}

describe("analyzeSwing", () => {
  it("finds phases and tempo", () => {
    const m = analyzeSwing(syntheticSwing());
    expect(hasSwing(m)).toBe(true);
    expect(m.phases.top!).toBeCloseTo(1.4, 1);
    expect(Math.abs(m.phases.impact! - 1.7)).toBeLessThan(0.05);
    expect(Math.abs(m.phases.finish! - 2.3)).toBeLessThan(0.1);
    expect(Math.abs(m.downswingSeconds! - 0.3)).toBeLessThan(0.05);
    expect(m.tempoRatio!).toBeGreaterThan(2.4);
    expect(m.tempoRatio!).toBeLessThan(3.3);
    expect(m.issues).toEqual([]);
  });

  it("converts slowed-down video to real seconds but keeps video times for phases", () => {
    const real = analyzeSwing(syntheticSwing());
    const slowed = analyzeSwing(syntheticSwing(), 0.125);
    expect(slowed.downswingSeconds!).toBeCloseTo(real.downswingSeconds! * 0.125, 6);
    expect(slowed.tempoRatio!).toBeCloseTo(real.tempoRatio!, 6);
    expect(slowed.phases.top).toBe(real.phases.top);
  });

  it("measures torso tilt", () => {
    expect(analyzeSwing(syntheticSwing({ tiltDeg: 30 })).torsoTiltAddress!).toBeCloseTo(30, 0);
  });

  it("reports no swing", () => {
    const seq = syntheticSwing();
    seq.frames.forEach((f) => {
      f.joints.leftWrist!.y = 0.3;
      f.joints.rightWrist!.y = 0.3;
    });
    const m = analyzeSwing(seq);
    expect(hasSwing(m)).toBe(false);
    expect(m.issues.length).toBeGreaterThan(0);
  });

  it("warns about unstable detection", () => {
    const m = analyzeSwing(syntheticSwing({ dropWristEvery: 2 }));
    expect(m.validFrameRatio).toBeLessThan(0.6);
    expect(m.issues.some((i) => i.includes("人體偵測不穩定"))).toBe(true);
  });

  it("handles empty input", () => {
    const m = analyzeSwing({ frames: [], aspectRatio: 1 });
    expect(hasSwing(m)).toBe(false);
    expect(m.validFrameRatio).toBe(0);
  });

  it("flags a recording that stops at the top", () => {
    const seq = syntheticSwing();
    seq.frames = seq.frames.filter((f) => f.time <= 1.45);
    const m = analyzeSwing(seq);
    expect(m.phases.top).toBeDefined();
    expect(m.phases.impact).toBeUndefined();
    expect(m.issues.some((i) => i.includes("找不到擊球畫格"))).toBe(true);
  });
});

describe("toJoints", () => {
  it("flips y and derives neck and root", () => {
    const lm = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, z: 0, visibility: 0.9 }));
    lm[11] = { x: 0.4, y: 0.3, z: 0, visibility: 0.9 };
    lm[12] = { x: 0.6, y: 0.3, z: 0, visibility: 0.8 };
    const j = toJoints(lm);
    expect(j.leftShoulder!.y).toBeCloseTo(0.7);
    expect(j.neck!.x).toBeCloseTo(0.5);
    expect(j.neck!.confidence).toBeCloseTo(0.8);
    expect(j.root).toBeDefined();
  });
});

describe("AI coach", () => {
  const feedback = {
    headline: "擊球時頭部前移",
    evidence: ["擊球畫格頭部比準備時前移"],
    drill: "打 10 球",
    retest_metric: "頭部位移 x",
    confidence: "medium",
    needs_reshoot: false,
    reshoot_reason: "",
    data_gaps: ["桿面角"],
  };

  it("parses structured output and skips non-text blocks", () => {
    const parsed = parseResponse({
      content: [{ type: "thinking" }, { type: "text", text: JSON.stringify(feedback) }],
      stop_reason: "end_turn",
    });
    expect(parsed.headline).toBe("擊球時頭部前移");
    expect(parsed.data_gaps).toEqual(["桿面角"]);
  });

  it("throws on refusal", () => {
    expect(() => parseResponse({ content: [], stop_reason: "refusal" })).toThrow(CoachError);
  });

  it("builds a request with images and structured output", () => {
    const m = analyzeSwing(syntheticSwing());
    const body = buildRequestBody(defaultSetup, m, "realTime", [{ label: "上桿頂點", videoTime: 1.4, jpegBase64: "AAAA" }]);
    expect(body.model).toBe("claude-opus-5-5");
    expect(body.output_config.format.type).toBe("json_schema");
    const content = body.messages[0].content as { type: string }[];
    expect(content.filter((c) => c.type === "image")).toHaveLength(1);
  });

  it("marks missing values in the prompt", () => {
    const text = buildContext(defaultSetup, { phases: {}, validFrameRatio: 0, analyzedFrameCount: 0, issues: [] }, "realTime", 0);
    expect(text).toContain("無法計算");
    expect(text).toContain("不傳送畫格");
  });
});
