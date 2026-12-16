import { ANALYZER_VERSION } from "../src/types";
import { describe, expect, it } from "vitest";
import { computeInsights, insightLines, parseCarryRange } from "../src/profile/insights";
import { emptyProfile, profileLines } from "../src/profile/types";
import type { SimSession, SimShot } from "../src/sim/types";

const pullFade = (i: number): SimShot => ({
  id: `p${i}`, clubSpeed: 100, ballSpeed: 140, launchV: 9, launchH: -5 - (i % 3), spinAxis: 6, spin: 3200, carry: 215 + i,
});

function session(shots: SimShot[], club = "1 號木"): SimSession {
  return { id: club + shots.length, createdAt: 0, club, handedness: "right", device: "", note: "", shots };
}

describe("computeInsights", () => {
  const profile = { ...emptyProfile("right"), misses: ["slice" as const], driverCarry: "240–260 碼", updatedAt: 1 };

  it("summarises each club from all sessions", () => {
    const ins = computeInsights([session([pullFade(0), pullFade(1)]), session([pullFade(2), pullFade(3)])], [], profile);
    expect(ins.totalShots).toBe(4);
    const d = ins.clubs[0];
    expect(d.club).toBe("1 號木");
    expect(d.sessions).toBe(2);
    expect(d.smash).toBeCloseTo(1.4);
    expect(d.dominantFlight).toEqual({ name: "Pull Fade", share: 1 });
  });

  it("compares self-reported misses with the data once there are enough shots", () => {
    const few = computeInsights([session([pullFade(0), pullFade(1)])], [], profile);
    expect(few.comparisons).toEqual([]);

    const ins = computeInsights([session([0, 1, 2, 3, 4, 5].map(pullFade))], [], profile);
    const text = ins.comparisons.join("\n");
    expect(text).toContain("你沒有選「起球偏左（拉）」");
    expect(text).toContain("「右曲（Slice／Fade）」和數據一致");
    expect(text).toContain("Pull Fade");
    expect(text).toContain("你沒有選「彈道太低」");
    expect(text).toContain("比預估短");
  });

  it("says when a claimed miss rarely shows up", () => {
    const straight = [0, 1, 2, 3, 4].map((i) => ({ id: `s${i}`, clubSpeed: 100, launchV: 13, launchH: 0.5, spinAxis: -0.5 }));
    const ins = computeInsights([session(straight)], [], profile);
    expect(ins.comparisons.join("\n")).toContain("只有 0% 是這樣");
  });

  it("averages tempo per camera angle, labelled as history only", () => {
    const video = (id: string) => ({
      id,
      setup: { club: "1 號木", handedness: "right", cameraAngle: "faceOn", goal: "" },
      metrics: { backswingSeconds: 0.93, downswingSeconds: 0.33, issues: [], analyzerVersion: ANALYZER_VERSION, phases: {}, validFrameRatio: 1, analyzedFrameCount: 1 },
    }) as never;
    const ins = computeInsights([], [video("a"), video("b")], undefined);
    expect(ins.tempo[0].ratio).toBeCloseTo(2.82, 2);
    const text = insightLines(ins).join("");
    expect(text).toContain("歷史影片節奏平均（僅供參考）：正面機位 2 支（1 號木 2）");
    expect(insightLines(ins, { withTempo: false }).join("")).not.toContain("節奏");
  });

  it("ignores videos analysed with the old tempo method", () => {
    const old = { id: "o", setup: { club: "1 號木", cameraAngle: "faceOn" }, metrics: { backswingSeconds: 0.6, downswingSeconds: 0.3, issues: [] } } as never;
    expect(computeInsights([], [old], undefined).tempo).toEqual([]);
  });
});

describe("helpers", () => {
  it("parses carry ranges", () => {
    expect(parseCarryRange("200–220 碼")).toEqual([200, 220]);
    expect(parseCarryRange("180 碼以下")).toEqual([0, 180]);
    expect(parseCarryRange("260 碼以上")).toEqual([260, 400]);
    expect(parseCarryRange("不確定")).toBeUndefined();
  });

  it("writes the self-report for the AI", () => {
    expect(profileLines(undefined)).toEqual(["（未填寫球友檔案）"]);
    const lines = profileLines({ ...emptyProfile("right"), misses: ["slice"], limitations: ["腰背"], updatedAt: 1 });
    expect(lines.join("\n")).toContain("自認常見失誤：右曲");
    expect(lines.join("\n")).toContain("身體限制：腰背");
  });
});
