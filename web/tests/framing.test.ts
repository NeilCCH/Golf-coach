import { describe, expect, it } from "vitest";
import { evaluateFraming, expectedHipX, videoToScreen, type FramingInput } from "../src/capture/framing";

const p = (x: number, y: number, confidence = 0.9) => ({ x, y, confidence });

/** 鼻子在 noseY、腳踝在 ankleY、髖部在 hipX 的人 */
function person(noseY: number, ankleY: number, hipX = 0.5): FramingInput {
  const hipY = (noseY + ankleY) / 2;
  return {
    nose: p(hipX, noseY),
    leftHip: p(hipX - 0.03, hipY),
    rightHip: p(hipX + 0.03, hipY),
    leftAnkle: p(hipX - 0.05, ankleY),
    rightAnkle: p(hipX + 0.05, ankleY),
  };
}

describe("evaluateFraming", () => {
  it("accepts a golfer standing on the ground line at a good size", () => {
    const r = evaluateFraming(person(0.33, 0.76));
    expect(r.status).toBe("good");
    expect(r.score).toBeGreaterThan(0.85);
  });

  it("reports no person when nothing is detected", () => {
    expect(evaluateFraming({}).status).toBe("noPerson");
    expect(evaluateFraming(person(0.33, 0.76)).status).toBe("good");
    const faint = person(0.33, 0.76);
    faint.nose = p(0.5, 0.33, 0.1);
    expect(evaluateFraming(faint).status).toBe("noPerson");
  });

  it("asks to step back when feet are cut off", () => {
    const input = person(0.3, 0.95);
    input.leftAnkle = undefined;
    input.rightAnkle = undefined;
    expect(evaluateFraming(input).status).toBe("feetOut");
  });

  it("detects too close and too far", () => {
    expect(evaluateFraming(person(0.15, 0.88)).status).toBe("tooClose");
    expect(evaluateFraming(person(0.6, 0.85)).status).toBe("tooFar");
  });

  it("tells which way to move sideways", () => {
    expect(evaluateFraming(person(0.33, 0.76, 0.75)).status).toBe("moveLeft");
    expect(evaluateFraming(person(0.33, 0.76, 0.25)).status).toBe("moveRight");
  });

  it("uses the expected hip position instead of the screen center", () => {
    expect(evaluateFraming(person(0.33, 0.76, 0.32), 0.32).status).toBe("good");
    expect(evaluateFraming(person(0.33, 0.76, 0.5), 0.32).status).toBe("moveLeft");
  });

  it("checks the vertical position of the feet", () => {
    expect(evaluateFraming(person(0.15, 0.6)).status).toBe("tooHigh");
    expect(evaluateFraming(person(0.45, 0.88)).status).toBe("tooLow");
  });
});

describe("expectedHipX", () => {
  const phone = { width: 390, height: 844 };
  it("places the down-the-line golfer left of center, mirrored for left-handers", () => {
    const right = expectedHipX("downTheLine", false, phone);
    const left = expectedHipX("downTheLine", true, phone);
    expect(right).toBeLessThan(0.45);
    expect(left).toBeGreaterThan(0.55);
    expect(right + left).toBeCloseTo(1, 5);
  });

  it("keeps the face-on golfer near the center", () => {
    expect(Math.abs(expectedHipX("faceOn", false, phone) - 0.5)).toBeLessThan(0.05);
  });
});

describe("videoToScreen", () => {
  it("maps directly when aspect ratios match", () => {
    expect(videoToScreen({ x: 0.25, y: 0.5 }, { width: 1080, height: 1920 }, { width: 540, height: 960 })).toEqual({ x: 0.25, y: 0.5 });
  });

  it("accounts for horizontal cropping with object-fit: cover", () => {
    // 橫向影片放進直向螢幕，左右被裁掉，畫面中線不變
    const center = videoToScreen({ x: 0.5, y: 0.5 }, { width: 1920, height: 1080 }, { width: 390, height: 844 });
    expect(center.x).toBeCloseTo(0.5);
    const edge = videoToScreen({ x: 0, y: 0.5 }, { width: 1920, height: 1080 }, { width: 390, height: 844 });
    expect(edge.x).toBeLessThan(0);
  });
});
