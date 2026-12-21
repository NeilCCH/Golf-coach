import { describe, expect, it } from "vitest";
import {
  attempts, availableMetrics, goalMet, measureDay, metricFor, sameActive, taskFromCoach, taskFromMetric, trend,
} from "../src/practice/tasks";
import type { CoachItem } from "../src/report/daily";
import type { SimSession, SimShot } from "../src/sim/types";
import type { ShotRecord } from "../src/types";

const CLUB = "7 號鐵";
const at = (d: number, h = 9, m = 0) => new Date(2026, 11, d, h, m).getTime();

let n = 0;
function video(day: number, back: number, down: number, extra: Partial<ShotRecord> = {}): ShotRecord {
  n += 1;
  return {
    id: `v${n}`,
    createdAt: at(day, 9, n % 60),
    source: "camera",
    setup: { club: CLUB, handedness: "right", cameraAngle: "downTheLine", goal: "自由練習" },
    mimeType: "video/mp4",
    playbackSpeed: "realTime",
    metrics: { backswingSeconds: back, downswingSeconds: down, issues: [] } as unknown as ShotRecord["metrics"],
    ...extra,
  };
}

function session(day: number, shots: Partial<SimShot>[], club = CLUB): SimSession {
  n += 1;
  return {
    id: `s${n}`,
    createdAt: at(day),
    club,
    handedness: "right",
    device: "",
    note: "",
    shots: shots.map((s, i) => ({ id: `s${n}-${i}`, ...s })),
  };
}

const coach = (title: string, extra: Partial<CoachItem> = {}): CoachItem => ({
  title,
  source: "模擬器",
  count: 1,
  evidence: [],
  drill: ["練法"],
  ...extra,
} as CoachItem);

describe("practice tasks: metrics", () => {
  it("maps coach items to a retest metric", () => {
    expect(metricFor({ ...coach("打點偏低"), ruleId: "low-strike" })).toBe("smash");
    expect(metricFor({ ...coach("由外往內"), ruleId: "out-to-in" })).toBe("offline");
    expect(metricFor({ ...coach("穩定度"), ruleId: "consistency" })).toBe("carrySpread");
    expect(metricFor(coach("節奏偏快", { source: "影片" }))).toBe("ratio");
    expect(metricFor(coach("站姿", { source: "影片" }))).toBeUndefined();
  });

  it("measures the day's tempo ratio from that club's videos", () => {
    const shots = [video(16, 0.9, 0.3), video(16, 0.8, 0.4), video(16, 1, 0.2, { setup: { club: "1 號木", handedness: "right", cameraAngle: "downTheLine", goal: "" } })];
    const m = measureDay("ratio", "2026-12-16", CLUB, shots, [])!;
    expect(m.n).toBe(2);
    expect(m.value).toBeCloseTo(2.5);
    expect(m.conditions[0]).toContain("影片 2 支");
  });

  it("measures simulator metrics, using absolute launch direction", () => {
    const sims = [session(16, [{ carry: 150, launchH: -3, smash: 1.3 }, { carry: 130, launchH: 1, smash: 1.36 }])];
    expect(measureDay("offline", "2026-12-16", CLUB, [], sims)!.value).toBeCloseTo(2);
    expect(measureDay("carrySpread", "2026-12-16", CLUB, [], sims)!.value).toBe(20);
    expect(measureDay("smash", "2026-12-16", CLUB, [], sims)!.value).toBeCloseTo(1.33);
    expect(measureDay("aoa", "2026-12-16", CLUB, [], sims)).toBeUndefined();
    expect(availableMetrics("2026-12-16", CLUB, [], sims)).toEqual(["smash", "offline", "carrySpread", "carry"]);
  });

  it("needs two shots for carry spread", () => {
    const sims = [session(16, [{ carry: 150 }])];
    expect(measureDay("carrySpread", "2026-12-16", CLUB, [], sims)).toBeUndefined();
  });

  it("judges trend and goal per metric", () => {
    expect(trend("offline", 4, 2.5)).toBe("better");
    expect(trend("smash", 1.3, 1.25)).toBe("worse");
    expect(trend("ratio", 2, 2.8)).toBe("better");
    expect(trend("ratio", 2.8, 3.2)).toBe("same");
    expect(goalMet("ratio", 3.1, CLUB)).toBe(true);
    expect(goalMet("offline", 2.4, CLUB)).toBe(false);
    expect(goalMet("carry", 160, CLUB)).toBeUndefined();
  });
});

describe("practice tasks: retest", () => {
  it("saves the report day's number as baseline and retests later days", () => {
    const sims = [
      session(14, [{ carry: 140, launchH: 6 }]),
      session(16, [{ carry: 150, launchH: -4 }, { carry: 145, launchH: 4 }]),
      session(18, [{ carry: 150, launchH: 1.5 }, { carry: 148, launchH: -1.5 }, { carry: 149, launchH: 2.5 }]),
    ];
    const task = taskFromCoach({ ...coach("出桿路徑由外往內"), ruleId: "out-to-in" }, CLUB, "2026-12-16", [], sims, at(16, 20));
    expect(task.metric).toBe("offline");
    expect(task.baseline).toMatchObject({ day: "2026-12-16", value: 4, n: 2 });
    expect(task.target).toBe("出球方向每球平均偏離 2° 內");

    const list = attempts(task, [], sims);
    expect(list.map((a) => a.day)).toEqual(["2026-12-18"]);
    expect(list[0].value).toBeCloseTo(1.83, 2);
    expect(list[0].trend).toBe("better");
    expect(list[0].delta).toBe("-2.2°");
    expect(list[0].met).toBe(true);
    // 只有球數不同，不算條件不同
    expect(list[0].differs).toEqual([]);
  });

  it("flags a different simulator or camera angle, and rounds deltas like the display", () => {
    const sims = [
      { ...session(16, [{ smash: 1.25 }, { smash: 1.23 }, { smash: 1.22 }]), device: "A 牌" },
      { ...session(18, [{ smash: 1.32 }, { smash: 1.33 }]), device: "B 牌" },
    ];
    const task = taskFromCoach({ ...coach("打點偏低"), ruleId: "low-smash" }, CLUB, "2026-12-16", [], sims);
    const [a] = attempts(task, [], sims);
    expect(a.delta).toBe("+0.10");
    expect(a.differs[0]).toBe("基準：模擬器 3 球（A 牌）；這次：模擬器 2 球（B 牌）");

    const videos = [video(16, 0.9, 0.3), video(18, 0.9, 0.3, { setup: { club: CLUB, handedness: "right", cameraAngle: "faceOn", goal: "" } })];
    const t2 = taskFromCoach(coach("節奏偏快", { source: "影片" }), CLUB, "2026-12-16", videos, []);
    const [b] = attempts(t2, videos, []);
    expect(b.delta).toBe("持平");
    expect(b.differs).toHaveLength(1);
  });

  it("starts without a baseline when the day has no data", () => {
    const task = taskFromMetric("aoa", CLUB, "2026-12-16", [], [], at(16));
    expect(task.baseline).toBeUndefined();
    expect(task.title).toBe("改善入射角");
    const later = [session(17, [{ aoa: 1.2 }])];
    const list = attempts(task, [], later);
    expect(list[0].delta).toBe("");
    expect(list[0].met).toBe(true);
  });

  it("finds the same active task", () => {
    const t = taskFromMetric("carry", CLUB, "2026-12-16", [], []);
    expect(sameActive([t], CLUB, "改善平均 Carry")).toBe(t);
    expect(taskFromMetric("carrySpread", CLUB, "2026-12-16", [], []).title).toBe("改善 Carry 最遠最近差");
    expect(sameActive([{ ...t, doneAt: 1 }], CLUB, "改善平均 Carry")).toBeUndefined();
    expect(sameActive([t], "1 號木", "改善平均 Carry")).toBeUndefined();
  });
});
