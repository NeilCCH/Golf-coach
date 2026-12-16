import { describe, expect, it } from "vitest";
import { buildDailyReport, carryDelta, compareItems, dayKey, dayParts, keyPoints, practiceDays, reportText, simTarget, tempoSource } from "../src/report/daily";
import type { SimSession } from "../src/sim/types";
import { ANALYZER_VERSION, type ShotRecord } from "../src/types";

const day = new Date(2026, 11, 16, 10).getTime();
const earlier = new Date(2026, 11, 10, 10).getTime();

const sim = (id: string, club: string, at: number, carries: number[]): SimSession => ({
  id, createdAt: at, club, handedness: "right", device: "", note: "",
  shots: carries.map((c, i) => ({ id: `${id}${i}`, clubSpeed: 100, ballSpeed: 145, carry: c, total: c + 20 })),
});

const video = (id: string, club: string, at: number, device?: { backswing: number; downswing: number }): ShotRecord => ({
  id, createdAt: at, source: "camera", mimeType: "", playbackSpeed: "realTime",
  setup: { club, handedness: "right", cameraAngle: "downTheLine", goal: "" },
  deviceTempo: device,
  metrics: { phases: {}, backswingSeconds: 0.88, downswingSeconds: 0.32, tempoRatio: 2.75, validFrameRatio: 1, analyzedFrameCount: 90, issues: [], analyzerVersion: ANALYZER_VERSION, headShiftY: -0.2 },
});

describe("daily report", () => {
  const sims = [sim("a", "1 號木", day, [200, 210, 220]), sim("b", "1 號木", earlier, [180, 190]), sim("c", "7 號鐵", day, [150])];
  const shots = [video("v1", "1 號木", day, { backswing: 0.89, downswing: 0.31 }), video("v2", "1 號木", day), video("old", "7 號鐵", earlier)];

  it("lists practice days, newest first", () => {
    expect(practiceDays(shots, sims)).toEqual([dayKey(day), dayKey(earlier)]);
  });

  it("groups the day by club with today's and running average distance", () => {
    const r = buildDailyReport(dayKey(day), shots, sims);
    expect(r.videoCount).toBe(2);
    expect(r.simShots).toBe(4);
    expect(r.clubs.map((c) => c.name)).toEqual(["1 號木桿", "7 號鐵桿"]);
    const driver = r.clubs[0];
    expect(driver.sim?.carry).toBeCloseTo(210, 6);
    expect(driver.sim?.carrySpread).toBe(20);
    expect(driver.history.carry).toBeCloseTo(200, 6);
    expect(driver.history.shots).toBe(5);
    expect(driver.video?.tempo?.device).toBe(1);
    expect(driver.video?.tempo?.video).toBe(1);
  });

  it("history only counts sessions up to that day", () => {
    const r = buildDailyReport(dayKey(earlier), shots, sims);
    expect(r.clubs.find((c) => c.club === "1 號木")?.history.carry).toBeCloseTo(185, 6);
  });

  it("writes a shareable text", () => {
    const text = reportText(buildDailyReport(dayKey(day), shots, sims));
    expect(text).toContain("練習報告 2026/12/16");
    expect(text).toContain("■ 1 號木桿");
    expect(text).toContain("今天平均 Carry 210 碼、Total 230 碼（最遠最近差 20 碼）・模擬器實測");
    expect(text).toContain("這支桿累積平均 Carry 200 碼");
    expect(text).toContain("自填設備 1 支、影片量測 1 支");
  });

  it("gives the layout its date, carry gain, tempo source and key points", () => {
    expect(dayParts(dayKey(day))).toEqual({ big: "12.16", sub: "2026 年・星期三" });
    const r = buildDailyReport(dayKey(day), shots, sims);
    const driver = r.clubs[0];
    expect(carryDelta(driver)).toBe(10);
    expect(driver.history.clubSpeed).toBe(100);
    expect(carryDelta(r.clubs[1])).toBeUndefined(); // 7 號鐵只有今天的球
    expect(tempoSource(driver.video?.tempo)).toBe("自填設備 1 支、影片量測 1 支");
    expect(keyPoints(driver).length).toBeLessThanOrEqual(4);
  });

  it("compares with the club's last practice, coaches each problem and plans the next session", () => {
    // 上次 1 號木：Carry 185、差 10 碼；今天 210、差 20 碼
    const r = buildDailyReport(dayKey(day), shots, sims);
    const driver = r.clubs[0];
    expect(driver.previous?.day).toBe(dayKey(earlier));
    const cmp = compareItems(driver);
    expect(cmp.find((x) => x.label === "Carry")).toEqual({ label: "Carry", text: "+25 碼", better: true });
    expect(cmp.find((x) => x.label === "落點差距")?.better).toBe(false);
    expect(cmp.find((x) => x.label === "擊球效率")?.text).toBe("持平");
    expect(r.clubs[1].previous?.day).toBe(dayKey(earlier)); // 上次只有影片
    expect(compareItems(r.clubs[1])).toEqual([]); // 今天沒有影片，沒有可比的數字
    expect(r.summary[0]).toContain("今天練了 2 支桿");
    expect(r.summary.join("")).toContain("1 號木桿 Carry比上次 +25 碼");
    expect(r.menu[0].title).toBe("暖身");
    expect(r.menu[r.menu.length - 1].title).toMatch(/^測試/);
    for (const c of r.clubs) for (const it of c.coach) expect(it.title).not.toContain("正常範圍");
    const text = reportText(r);
    expect(text).toContain("【今日總評】");
    expect(text).toContain("【下次練習菜單】");
    expect(text).toContain("比上次（12/10）：Carry +25 碼");
  });

  it("gives every simulator problem a number to check next time", () => {
    for (const id of ["low-strike", "high-strike", "out-to-in", "open-face", "in-to-out", "closed-face", "low-smash", "negative-aoa", "consistency", "tempo"]) {
      expect(simTarget(id, { club: "1 號木", smash: 1.38, clubSpeed: 100 })).toBeTruthy();
    }
    expect(simTarget("low-smash", { club: "7 號鐵", smash: 1.3 })).toBe("擊球效率從 1.30 提高到 1.33 以上");
  });
});

