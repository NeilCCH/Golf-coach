import { describe, expect, it } from "vitest";
import { analyzeSwing } from "../src/analysis/swingAnalyzer";
import { toJoints } from "../src/analysis/poseExtractor";
import { buildRequestBody, parseResponse, CoachError } from "../src/coach/client";
import { buildContext } from "../src/coach/prompt";
import { defaultSetup, hasSwing, type JointName, type JointPoint, type PoseFrame, type PoseSequence } from "../src/types";

/** 合成揮桿：準備 → 0.5s 起桿 → 1.4s 頂點 → 1.7s 擊球 → 2.3s 收桿 */
function syntheticSwing({ fps = 60, tiltDeg = 35, dropWristEvery = 0, stretch = 1, stance = 0 } = {}): PoseSequence {
  const frames: PoseFrame[] = [];
  const tilt = (tiltDeg * Math.PI) / 180;
  for (let i = 0; i / fps <= 2.8; i++) {
    const t = i / fps;
    const handY =
      t < 0.5 ? 0.3 : t < 1.4 ? 0.3 + (0.5 * (t - 0.5)) / 0.9 : t < 1.7 ? 0.8 - (0.5 * (t - 1.4)) / 0.3 : t < 2.3 ? 0.3 + (0.55 * (t - 1.7)) / 0.6 : 0.85;
    const root: JointPoint = { x: 0.5, y: 0.45, confidence: 0.9 };
    const neck: JointPoint = { x: 0.5 + 0.2 * Math.sin(tilt), y: 0.45 + 0.2 * Math.cos(tilt), confidence: 0.9 };
    const joints: Partial<Record<JointName, JointPoint>> = { root, neck, nose: { x: neck.x + 0.02, y: neck.y + 0.03, confidence: 0.9 } };
    if (stance > 0) {
      // 肩寬 0.1；腳踝寬 = stance × 肩寬
      joints.leftShoulder = { x: neck.x - 0.05, y: neck.y, confidence: 0.9 };
      joints.rightShoulder = { x: neck.x + 0.05, y: neck.y, confidence: 0.9 };
      joints.leftAnkle = { x: 0.5 - stance * 0.05, y: 0.05, confidence: 0.9 };
      joints.rightAnkle = { x: 0.5 + stance * 0.05, y: 0.05, confidence: 0.9 };
    }
    if (dropWristEvery === 0 || i % dropWristEvery !== 0) {
      joints.leftWrist = { x: 0.52, y: handY, confidence: 0.8 };
      joints.rightWrist = { x: 0.54, y: handY, confidence: 0.8 };
    }
    frames.push({ time: t * stretch, joints });
  }
  return { frames, aspectRatio: 1 };
}

/** 只指定雙手高度的揮桿：points 是 [秒, 高度]，之間線性內插 */
function handProfile(points: [number, number][], fps = 60): PoseSequence {
  const frames: PoseFrame[] = [];
  const end = points[points.length - 1][0];
  for (let i = 0; i / fps <= end; i++) {
    const t = i / fps;
    const k = Math.max(0, points.findIndex(([pt]) => pt > t) - 1);
    const [t0, y0] = points[k];
    const [t1, y1] = points[Math.min(k + 1, points.length - 1)];
    const handY = t1 > t0 ? y0 + ((y1 - y0) * (t - t0)) / (t1 - t0) : y0;
    const root: JointPoint = { x: 0.5, y: 0.45, confidence: 0.9 };
    const neck: JointPoint = { x: 0.6, y: 0.61, confidence: 0.9 };
    frames.push({ time: t, joints: { root, neck, leftWrist: { x: 0.52, y: handY, confidence: 0.8 }, rightWrist: { x: 0.54, y: handY, confidence: 0.8 } } });
  }
  return { frames, aspectRatio: 1 };
}

describe("analyzeSwing", () => {
  it("finds impact when the hands stay a little above address (down the line)", () => {
    // 擊球時雙手只回到準備高度上方 26%（真實影片常見），收桿和頂點一樣高並停住到影片結束
    const m = analyzeSwing(handProfile([[0, 0.3], [0.5, 0.3], [1.4, 0.8], [1.7, 0.43], [2.2, 0.8], [3.2, 0.8]]));
    expect(Math.abs(m.phases.top! - 1.4)).toBeLessThan(0.1);
    expect(Math.abs(m.phases.impact! - 1.7)).toBeLessThan(0.05);
    expect(m.issues).toEqual([]);
  });

  it("does not take slowly lowered hands after the finish as impact", () => {
    // 舉高後慢慢放下（1.2 秒才掉到一半），不是擊球
    const m = analyzeSwing(handProfile([[0, 0.3], [0.5, 0.3], [1.4, 0.8], [2.0, 0.8], [3.2, 0.5], [3.4, 0.5]]));
    expect(m.phases.impact).toBeUndefined();
  });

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
    // 同一支揮桿用 8 倍慢動作錄：影片時間拉長 8 倍
    const slowed = analyzeSwing(syntheticSwing({ stretch: 8 }), 0.125);
    expect(slowed.downswingSeconds!).toBeCloseTo(real.downswingSeconds!, 2);
    expect(slowed.tempoRatio!).toBeCloseTo(real.tempoRatio!, 1);
    expect(slowed.phases.top!).toBeCloseTo(real.phases.top! * 8, 1);
  });

  it("records the address stance and hand reach", () => {
    const m = analyzeSwing(syntheticSwing({ tiltDeg: 0, stance: 1.3 }));
    expect(m.addressStance!).toBeCloseTo(1.3, 2);
    // 雙手平均 x 0.53，骨盆 0.5，軀幹長 0.2
    expect(m.addressReach!).toBeCloseTo(0.15, 2);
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

  it("ignores walking into the shot before address", () => {
    // 前 1.5 秒還在走位、手忽高忽低，之後才站好揮桿
    const swing = syntheticSwing();
    const frames: PoseFrame[] = [];
    for (let i = 0; i < 90; i++) {
      const t = i / 60;
      const handY = 0.45 + 0.12 * Math.sin(t * 6);
      const base = swing.frames[0].joints;
      frames.push({
        time: t,
        joints: { ...base, leftWrist: { x: 0.3 + t * 0.1, y: handY, confidence: 0.8 }, rightWrist: { x: 0.32 + t * 0.1, y: handY, confidence: 0.8 } },
      });
    }
    swing.frames.forEach((f) => frames.push({ ...f, time: f.time + 1.5 }));
    const m = analyzeSwing({ frames, aspectRatio: 1 });
    expect(Math.abs(m.phases.top! - 2.9)).toBeLessThan(0.1);
    expect(Math.abs(m.phases.impact! - 3.2)).toBeLessThan(0.05);
    expect(m.backswingSeconds!).toBeGreaterThan(m.downswingSeconds!);
  });

  it("keeps hands that leave the top of the frame as high", () => {
    // 上桿頂點附近手超出畫面上緣，模型可信度掉到很低、y 超過 1
    const seq = syntheticSwing();
    seq.frames.forEach((f) => {
      const y = f.joints.leftWrist!.y;
      if (y > 0.7) {
        const out = 0.97 + (y - 0.7) * 1.5;
        f.joints.leftWrist = { ...f.joints.leftWrist!, y: out, confidence: 0.05 };
        f.joints.rightWrist = { ...f.joints.rightWrist!, y: out, confidence: 0.05 };
      }
    });
    const m = analyzeSwing(seq);
    expect(Math.abs(m.phases.top! - 1.4)).toBeLessThan(0.1);
    expect(Math.abs(m.phases.impact! - 1.7)).toBeLessThan(0.05);
    expect(Math.abs(m.downswingSeconds! - 0.3)).toBeLessThan(0.08);
    expect(m.tempoRatio!).toBeGreaterThan(2);
    expect(m.issues.some((i) => i.includes("畫面邊緣"))).toBe(true);
  });

  it("treats wrists that vanish at the top edge as still high", () => {
    const seq = syntheticSwing();
    // 把原本的 0.75 當成畫面上緣（換算成 0.95），超過的手腕偵測不到：頂點前後的手都不見了
    seq.frames.forEach((f) => {
      for (const k of ["leftWrist", "rightWrist"] as const) {
        const w = f.joints[k];
        if (w && w.y > 0.75) delete f.joints[k];
        else if (w) f.joints[k] = { ...w, y: w.y * (0.95 / 0.75) };
      }
    });
    const m = analyzeSwing(seq);
    expect(Math.abs(m.phases.top! - 1.4)).toBeLessThan(0.12);
    expect(Math.abs(m.phases.impact! - 1.7)).toBeLessThan(0.05);
    expect(m.backswingSeconds!).toBeGreaterThan(m.downswingSeconds!);
  });

  it("catches a slow, smooth takeaway", () => {
    // 上桿前段很慢（緩起）：0.5 秒起桿，手的高度照平方曲線慢慢加速到 1.4 秒頂點
    const seq = syntheticSwing();
    seq.frames.forEach((f) => {
      if (f.time >= 0.5 && f.time < 1.4) {
        const y = 0.3 + 0.5 * ((f.time - 0.5) / 0.9) ** 2;
        f.joints.leftWrist = { ...f.joints.leftWrist!, y };
        f.joints.rightWrist = { ...f.joints.rightWrist!, y };
      }
    });
    const m = analyzeSwing(seq);
    expect(m.phases.takeaway!).toBeLessThan(0.66);
    expect(m.backswingSeconds!).toBeGreaterThan(0.75);
  });

  it("is not fooled by single glitch frames", () => {
    const seq = syntheticSwing();
    // 上桿途中一格手被誤判到腳邊，下桿途中一格誤判到頭上
    for (const t of [1.0, 1.55]) {
      const f = seq.frames.find((fr) => Math.abs(fr.time - t) < 1e-6)!;
      const y = t === 1.0 ? 0.05 : 0.95;
      f.joints.leftWrist = { ...f.joints.leftWrist!, y };
      f.joints.rightWrist = { ...f.joints.rightWrist!, y };
    }
    const m = analyzeSwing(seq);
    expect(m.phases.top!).toBeCloseTo(1.4, 1);
    expect(Math.abs(m.phases.impact! - 1.7)).toBeLessThan(0.05);
  });

  it("does not report reversed tempo", () => {
    // 上桿很快、下桿很慢：不合理，應該不顯示秒數並提示
    const frames: PoseFrame[] = [];
    const base = syntheticSwing().frames[0].joints;
    for (let i = 0; i / 60 <= 4; i++) {
      const t = i / 60;
      const y = t < 0.5 ? 0.3 : t < 0.8 ? 0.3 + (0.5 * (t - 0.5)) / 0.3 : t < 2.3 ? 0.8 - (0.5 * (t - 0.8)) / 1.5 : t < 3 ? 0.3 + (0.5 * (t - 2.3)) / 0.7 : 0.8;
      frames.push({ time: t, joints: { ...base, leftWrist: { x: 0.52, y, confidence: 0.8 }, rightWrist: { x: 0.54, y, confidence: 0.8 } } });
    }
    const m = analyzeSwing({ frames, aspectRatio: 1 });
    expect(m.tempoRatio).toBeUndefined();
    expect(m.backswingSeconds).toBeUndefined();
    expect(m.issues.some((i) => i.includes("不可靠"))).toBe(true);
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
