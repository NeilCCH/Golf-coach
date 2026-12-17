import { describe, expect, it } from "vitest";
import { analyzeSession, classifyBallFlight } from "../src/sim/diagnose";
import { idealRange, rangeStatus } from "../src/sim/ranges";
import { formatValue, withDerived, type SimSession } from "../src/sim/types";

/** 使用者實測的兩球一號木數據（右手、100 mph） */
function driverSession(): SimSession {
  return {
    id: "s1",
    createdAt: 0,
    club: "1 號木",
    handedness: "right",
    device: "",
    note: "",
    tempo: { backswing: 0.93, downswing: 0.33, source: "manual" },
    shots: [
      { id: "a", clubSpeed: 100, ballSpeed: 141.1, smash: 1.41, aoa: 0.6, launchV: 9.5, spinLoft: 10.2, spin: 3264, height: 62.9, flightTime: 5.7, launchH: -4.8, spinAxis: 7.3, carry: 222.3, roll: 11.4, total: 233.7, lateral: -7 },
      { id: "b", clubSpeed: 100, ballSpeed: 137.9, smash: 1.38, aoa: 2.2, launchV: 7.9, spinLoft: 6.1, spin: 3196, height: 47.5, flightTime: 5.2, launchH: -8, spinAxis: 5, carry: 208.1, roll: 15, total: 223.1, lateral: -22.2 },
    ],
  };
}

describe("ideal ranges for a 100 mph driver", () => {
  it("matches the reference table", () => {
    expect(idealRange("ballSpeed", "1 號木", 100)?.text).toBe("145 – 150 mph");
    expect(idealRange("launchV", "1 號木", 100)?.text).toBe("12.0 – 14.0°");
    expect(idealRange("spin", "1 號木", 100)?.text).toBe("2000 – 2400 rpm");
    expect(idealRange("carry", "1 號木", 100)?.text).toBe("235 – 245 碼");
    expect(idealRange("total", "1 號木", 100)?.text).toBe("255 – 270 碼");
    expect(idealRange("height", "1 號木", 100)?.text).toBe("75 – 95 ft");
  });

  it("asks slower swings for more launch and spin", () => {
    expect(idealRange("launchV", "1 號木", 90)!.min!).toBeGreaterThan(idealRange("launchV", "1 號木", 100)!.min!);
    expect(idealRange("spin", "1 號木", 90)!.min!).toBeGreaterThan(2000);
  });

  it("rates values", () => {
    expect(rangeStatus(3264, idealRange("spin", "1 號木", 100))).toBe("high");
    expect(rangeStatus(9.5, idealRange("launchV", "1 號木", 100))).toBe("low");
    expect(rangeStatus(1.47, idealRange("smash", "1 號木", 100))).toBe("ok");
  });

  it("uses club-appropriate smash for irons and skips driver-only ranges", () => {
    expect(idealRange("smash", "7 號鐵", 85)?.min).toBe(1.33);
    expect(idealRange("spin", "7 號鐵", 85)).toBeUndefined();
  });
});

describe("analyzeSession", () => {
  it("finds the low-face strike and out-to-in path in the reference data", () => {
    const a = analyzeSession(driverSession(), { head: "", loft: "", adjustments: "", shaft: "", flex: "", notes: "", shaftWeight: 40 });
    const ids = a.diagnoses.map((d) => d.id);
    expect(ids).toContain("low-strike");
    expect(ids).toContain("out-to-in");
    expect(ids).not.toContain("tempo"); // 2.82 : 1 屬於正常
    expect(a.ballFlight).toBe("Pull Fade");
    expect(a.equipment.some((e) => e.kind === "avoid" && e.text.includes("Draw"))).toBe(true);
    expect(a.equipment.some((e) => e.kind === "later" && e.text.includes("50 克"))).toBe(true);
    expect(a.diagnoses[0].severity).toBe("high");
  });

  it("mirrors directions for a left-handed golfer", () => {
    const s = driverSession();
    s.handedness = "left";
    s.shots = s.shots.map((x) => ({ ...x, launchH: -(x.launchH ?? 0), spinAxis: -(x.spinAxis ?? 0) }));
    const a = analyzeSession(s);
    expect(a.diagnoses.map((d) => d.id)).toContain("out-to-in");
    expect(a.ballFlight).toBe("Pull Fade");
  });

  it("ignores excluded shots", () => {
    const s = driverSession();
    s.shots[1].excluded = true;
    expect(analyzeSession(s).shots).toHaveLength(1);
  });

  it("flags an open face push slice and suggests draw settings", () => {
    const s = driverSession();
    s.shots = [{ id: "x", clubSpeed: 95, smash: 1.46, launchV: 13, spin: 2400, launchH: 5, spinAxis: 12, carry: 230 }];
    const a = analyzeSession(s);
    expect(a.diagnoses[0].id).toBe("open-face");
    expect(a.equipment.some((e) => e.kind === "try")).toBe(true);
  });
});

describe("helpers", () => {
  it("derives smash and total", () => {
    const s = withDerived({ id: "x", clubSpeed: 100, ballSpeed: 141.1, carry: 222.3, roll: 11.4 });
    expect(s.smash).toBe(1.41);
    expect(s.total).toBeCloseTo(233.7);
  });

  it("formats directional values", () => {
    expect(formatValue("launchH", -4.8)).toBe("4.8° L");
    expect(formatValue("lateral", 22.2)).toBe("22.2 碼 R");
    expect(formatValue("spin", 3264)).toBe("3264 rpm");
  });

  it("classifies ball flights", () => {
    expect(classifyBallFlight(0.5, -4, "right")).toBe("Draw");
    expect(classifyBallFlight(-4, 12, "right")).toBe("Pull Slice");
    expect(classifyBallFlight(1, 1, "right")).toBe("Straight");
  });
});

import { buildMarkdownReport } from "../src/sim/report";
import { buildSimContext } from "../src/sim/coach";

describe("report and AI context", () => {
  it("builds a markdown report in the reference format", () => {
    const s = driverSession();
    s.equipment = { head: "TaylorMade Qi4D 標準版", loft: "", adjustments: "9g×2 後方", shaft: "40-X", shaftWeight: 40, flex: "X", notes: "" };
    const md = buildMarkdownReport(s, analyzeSession(s));
    expect(md).toContain("## 2. 模擬器實測數據（2 球）");
    expect(md).toContain("| **起飛角 Launch V** | 9.5° | 7.9° | 8.7° | 12.0 – 14.0° | 偏低 |");
    expect(md).toContain("上桿 0.93 秒／下桿 0.33 秒（約 2.82 : 1）");
    expect(md).toContain("打點偏低");
    expect(md).toContain("**避免**");
  });

  it("gives the AI every shot, the ideal ranges and the rule findings", () => {
    const s = driverSession();
    const text = buildSimContext(s, analyzeSession(s));
    expect(text).toContain("第 2 球：");
    expect(text).toContain("出球方向 8.0° L");
    expect(text).toContain("理想 2000 – 2400 rpm，偏高");
    expect(text).toContain("App 規則判斷");
    expect(text).toContain("比例 2.82 : 1");
  });
});

describe("equipment advice follows what the club can adjust", () => {
  const base = { head: "", loft: "", adjustments: "", shaft: "", flex: "", notes: "" };

  it("names only the closing moves this club has when warning about a pull fade", () => {
    const a = analyzeSession(driverSession(), { ...base, adjustable: { weights: ["back", "front"], sleeveLoft: true, sleeveLie: false } });
    const avoid = a.equipment.filter((e) => e.kind === "avoid").map((e) => e.text).join("\n");
    expect(avoid).toContain("套筒加大桿面角度");
    expect(avoid).not.toContain("跟部");
    expect(a.equipment.some((e) => e.kind === "try" && e.text.includes("後方"))).toBe(true);
  });

  it("skips weight advice the club cannot follow", () => {
    const a = analyzeSession(driverSession(), { ...base, adjustable: { weights: [], sleeveLoft: false, sleeveLie: false } });
    expect(a.equipment.some((e) => e.text.includes("後方（Back）"))).toBe(false);
    expect(a.equipment.some((e) => e.text.includes("Higher"))).toBe(false);
  });

  it("suggests a draw head when an open face cannot be adjusted", () => {
    const s = driverSession();
    s.shots = [{ id: "x", clubSpeed: 95, smash: 1.46, launchV: 13, spin: 2400, launchH: 5, spinAxis: 12, carry: 230 }];
    const a = analyzeSession(s, { ...base, adjustable: { weights: [], sleeveLoft: false, sleeveLie: false } });
    expect(a.equipment.some((e) => e.kind === "later" && e.text.includes("Draw 版本"))).toBe(true);
    const b = analyzeSession(s, { ...base, adjustable: { weights: ["heel"], sleeveLoft: false, sleeveLie: true } });
    expect(b.equipment.some((e) => e.kind === "try" && e.text.includes("配重移往跟部") && e.text.includes("Upright"))).toBe(true);
  });
});

describe("ball flight is judged shot by shot", () => {
  const session = (shots: SimSession["shots"], handedness: SimSession["handedness"] = "right"): SimSession => ({
    id: "f", createdAt: 0, club: "1 號木", handedness, device: "", note: "", shots,
  });
  const directionIds = ["out-to-in", "open-face", "in-to-out", "closed-face"];

  it("does not combine launch direction and spin axis from different shots", () => {
    const a = analyzeSession(session([{ id: "1", launchH: -6 }, { id: "2", spinAxis: 8 }]));
    expect(a.flight.classified).toBe(0);
    expect(a.flight.total).toBe(2);
    expect(a.flight.note).toContain("可判斷 0 球");
    expect(a.ballFlight).toBeUndefined();
    expect(a.diagnoses.map((d) => d.id).some((id) => directionIds.includes(id))).toBe(false);
  });

  it("keeps opposite shots apart instead of averaging them into a straight ball", () => {
    const a = analyzeSession(session([{ id: "1", launchH: -6, spinAxis: 8 }, { id: "2", launchH: 6, spinAxis: -8 }]));
    expect(a.flight.counts).toEqual([{ name: "Pull Fade", n: 1 }, { name: "Push Draw", n: 1 }]);
    expect(a.ballFlight).toBe("Pull Fade／Push Draw 並列");
    expect(a.flight.note).not.toContain("Straight");
    expect(a.diagnoses.map((d) => d.id).some((id) => directionIds.includes(id))).toBe(false);
    const c = a.diagnoses.find((d) => d.id === "consistency");
    expect(c?.title).toBe("球路左右不一，擊球一致性不足");
    expect(c?.evidence[0]).toContain("Pull Fade 1 球、Push Draw 1 球");
  });

  it("counts only shots with both fields, ignores excluded ones, and still averages each field on its own", () => {
    const a = analyzeSession(session([
      { id: "a", launchH: -5, spinAxis: 6 },
      { id: "b", launchH: -4, spinAxis: 7 },
      { id: "c", launchH: -3 },
      { id: "d", launchH: 5, spinAxis: -6 },
      { id: "e", launchH: -5, spinAxis: 6, excluded: true },
    ]));
    expect(a.flight.total).toBe(4);
    expect(a.flight.classified).toBe(3);
    expect(a.flight.note).toContain("1 球缺出球方向或旋轉軸");
    expect(a.ballFlight).toBe("Pull Fade");
    const d = a.diagnoses.find((x) => x.id === "out-to-in");
    expect(d?.evidence[0]).toBe("可判斷球路的 3 球中有 2 球是這個球路");
    expect(a.averages.launchH).toBeCloseTo(-1.75);
  });

  it("a single classifiable shot is classified, with its advice marked as a first look", () => {
    const a = analyzeSession(session([{ id: "x", launchH: 5, spinAxis: 12 }]));
    expect(a.ballFlight).toBe("Push Slice");
    const d = a.diagnoses.find((x) => x.id === "open-face");
    expect(d?.severity).toBe("medium");
    expect(d?.evidence[0]).toContain("僅供參考");
  });

  it("gives mirror-image stance and swing directions to right- and left-handed golfers", () => {
    const right = analyzeSession(session([{ id: "1", launchH: -6, spinAxis: 8 }, { id: "2", launchH: -5, spinAxis: 7 }]));
    const left = analyzeSession(session([{ id: "1", launchH: 6, spinAxis: -8 }, { id: "2", launchH: 5, spinAxis: -7 }], "left"));
    const r = right.diagnoses.find((d) => d.id === "out-to-in")!;
    const l = left.diagnoses.find((d) => d.id === "out-to-in")!;
    expect(right.ballFlight).toBe("Pull Fade");
    expect(left.ballFlight).toBe("Pull Fade");
    expect(r.title).toContain("起球偏左、往右曲");
    expect(l.title).toContain("起球偏右、往左曲");
    expect(r.advice[0]).toBe("站姿微關（後腳往後退半步），讓肩膀和腳尖線對齊目標右側");
    expect(l.advice[0]).toBe("站姿微關（後腳往後退半步），讓肩膀和腳尖線對齊目標左側");
    expect(r.advice[1]).toContain("一點鐘");
    expect(l.advice[1]).toContain("十一點鐘");
  });

  it("the screen, the markdown report and the AI input share one flight result", () => {
    const s = session([{ id: "1", launchH: -6, spinAxis: 8 }, { id: "2", launchH: 6, spinAxis: -8 }, { id: "3", launchH: 1 }]);
    const a = analyzeSession(s);
    expect(buildMarkdownReport(s, a)).toContain(`**球路分布**：${a.flight.note}`);
    expect(buildSimContext(s, a)).toContain(`球路分布：${a.flight.note}`);
    expect(buildSimContext(s, a)).toContain("球路判定（逐球分類）：Pull Fade／Push Draw 並列");
  });
});
