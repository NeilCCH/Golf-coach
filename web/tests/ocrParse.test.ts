import { describe, expect, it } from "vitest";
import { parseSimWords, type OcrWord } from "../src/sim/ocrParse";

/** 在 (x, y) 放一串字，每個字寬約 10px／字元，字高 20 */
function words(x: number, y: number, text: string, h = 20): OcrWord[] {
  const out: OcrWord[] = [];
  let cx = x;
  for (const t of text.split(" ")) {
    out.push({ text: t, x0: cx, y0: y, x1: cx + t.length * (h / 2), y1: y + h });
    cx += t.length * (h / 2) + h / 2;
  }
  return out;
}

describe("parseSimWords", () => {
  it("reads a tile layout with labels above values", () => {
    // 4 欄 × 2 列的方塊：標籤在上、數字在下
    const w = [
      ...words(20, 20, "Club Speed"), ...words(20, 50, "95.2", 36), ...words(140, 60, "mph"),
      ...words(260, 20, "Ball Speed"), ...words(260, 50, "136.1", 36),
      ...words(500, 20, "Launch Angle"), ...words(500, 50, "12.4°", 36),
      ...words(740, 20, "Spin Rate"), ...words(740, 50, "2650", 36), ...words(840, 60, "rpm"),
      ...words(20, 140, "Carry"), ...words(20, 170, "214.3", 36),
      ...words(260, 140, "Total"), ...words(260, 170, "231", 36),
      ...words(500, 140, "Launch Direction"), ...words(500, 170, "2.1", 36), ...words(560, 180, "L"),
      ...words(740, 140, "Spin Axis"), ...words(740, 170, "R5.3", 36),
    ];
    const { shot, found } = parseSimWords(w);
    expect(shot).toEqual({ clubSpeed: 95.2, ballSpeed: 136.1, launchV: 12.4, spin: 2650, carry: 214.3, total: 231, launchH: -2.1, spinAxis: 5.3 });
    expect(found).toBe(8);
  });

  it("reads a list layout with values to the right", () => {
    const w = [
      ...words(20, 20, "Club Speed"), ...words(300, 20, "88.0 mph"),
      ...words(20, 50, "Smash Factor"), ...words(300, 50, "1.41"),
      ...words(20, 80, "Spin Loft"), ...words(300, 80, "14.2°"),
      ...words(20, 110, "Spin"), ...words(300, 110, "3,120"),
      ...words(20, 140, "Club Path"), ...words(300, 140, "-3.4"),
      ...words(20, 170, "Face Angle"), ...words(300, 170, "1.2 R"),
      ...words(20, 200, "Offline"), ...words(300, 200, "12 L"),
    ];
    const { shot } = parseSimWords(w);
    expect(shot.clubSpeed).toBe(88);
    expect(shot.smash).toBe(1.41);
    expect(shot.spinLoft).toBe(14.2);
    expect(shot.clubPath).toBe(-3.4);
    expect(shot.faceAngle).toBe(1.2);
    expect(shot.lateral).toBe(-12);
    // 「3,120」是千分位
    expect(shot.spin).toBe(3120);
  });

  it("reads Chinese labels", () => {
    const w = [...words(20, 20, "桿頭速度"), ...words(20, 50, "92.5", 36), ...words(200, 20, "飛行距離"), ...words(200, 50, "205", 36)];
    expect(parseSimWords(w).shot).toEqual({ clubSpeed: 92.5, carry: 205 });
  });

  it("ignores values outside the plausible range", () => {
    const w = [...words(20, 20, "Club Speed"), ...words(300, 20, "2024")];
    expect(parseSimWords(w).found).toBe(0);
  });
});

describe("photo quirks", () => {
  it("reads 22.21 as 22.2 L and 50R as 5.0 R on a decimal screen", () => {
    const w = [
      ...words(20, 20, "Lateral yds"), ...words(20, 50, "22.21", 36),
      ...words(260, 20, "Ball Speed mph"), ...words(260, 50, "137.9", 36),
      ...words(500, 20, "Club Speed mph"), ...words(500, 50, "100.0", 36),
      ...words(740, 20, "Spin Axis"), ...words(740, 50, "50R", 36),
      ...words(20, 140, "Smash"), ...words(20, 170, "1.38", 36),
      ...words(260, 140, "Shot Type"), ...words(260, 170, "Pull Fade", 36),
    ];
    const { shot } = parseSimWords(w);
    expect(shot.lateral).toBe(-22.2);
    expect(shot.spinAxis).toBe(5);
    expect(shot.ballSpeed).toBe(137.9);
    expect(shot.shotType).toBe("Pull Fade");
  });

  it("matches labels with a missing letter", () => {
    const w = [...words(20, 20, "all Speed mph"), ...words(20, 50, "141.1", 36), ...words(260, 20, "Flight Ti"), ...words(260, 50, "5.7", 36)];
    const { shot } = parseSimWords(w);
    expect(shot.ballSpeed).toBe(141.1);
    expect(shot.flightTime).toBe(5.7);
  });
});

describe("findClub", () => {
  it("maps simulator club names to the app's clubs", async () => {
    const { findClub } = await import("../src/sim/ocrParse");
    expect(findClub(["Club", "Driver"])).toBe("1 號木");
    expect(findClub(["3", "Wood"])).toBe("3 號木");
    expect(findClub(["7i"])).toBe("7 號鐵");
    expect(findClub(["4", "Hybrid"])).toBe("4 號小雞腿");
    expect(findClub(["PW"])).toBe("P 桿");
    expect(findClub(["Sand", "Wedge"])).toBe("S 桿");
    expect(findClub(["Ball", "Standard"])).toBeUndefined();
  });

  it("reports the club with the parsed shot", () => {
    const w = [...words(20, 20, "Club"), ...words(20, 50, "Driver", 36), ...words(260, 20, "Carry yds"), ...words(260, 50, "222.3", 36)];
    const r = parseSimWords(w);
    expect(r.club).toBe("1 號木");
    expect(r.shot.carry).toBe(222.3);
  });
});
