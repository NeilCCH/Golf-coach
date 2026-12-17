import { describe, expect, it } from "vitest";
import {
  groupStats, MAX_PICK, practiceGroups, randomPick, recommend, replacePick, sampleNote, togglePick, validPicks, type PracticeBall,
} from "../src/practice/fiveBall";
import type { ShotRecord } from "../src/types";

let n = 0;
/** 只有揮桿分析（節奏）的影片 */
function shot(extra: Partial<ShotRecord> = {}, analyzed = true): ShotRecord {
  n += 1;
  return {
    id: `s${n}`,
    createdAt: new Date(2026, 11, 16, 9, n).getTime(),
    source: "camera",
    setup: { club: "7 號鐵", handedness: "right", cameraAngle: "downTheLine", goal: "自由練習" },
    mimeType: "video/mp4",
    playbackSpeed: "realTime",
    metrics: analyzed
      ? ({ phases: { top: 1, impact: 1.3 }, validFrameRatio: 1, analyzedFrameCount: 60, issues: [] } as unknown as ShotRecord["metrics"])
      : undefined,
    ...extra,
  };
}

const ball = (b: Partial<PracticeBall>, extra: Partial<ShotRecord> = {}): PracticeBall => ({ shot: shot(extra), ...b });
const ids = (p: { id: string }[]) => p.map((x) => x.id);

describe("five-ball practice: picking", () => {
  it("groups videos by day and club", () => {
    const a = shot();
    const b = shot({ setup: { ...a.setup, club: "1 號木" } });
    const c = shot({ createdAt: new Date(2026, 11, 15, 9).getTime() });
    const groups = practiceGroups([a, b, c]);
    expect(groups.map((g) => `${g.day} ${g.club} ${g.shots.length}`).sort()).toEqual([
      "2026-12-15 7 號鐵 1",
      "2026-12-16 1 號木 1",
      "2026-12-16 7 號鐵 1",
    ]);
    expect(groups[groups.length - 1].day).toBe("2026-12-15");
  });

  it("one usable ball: picks it and says it is the only one", () => {
    const balls = [ball({ ratio: 3 }), { shot: shot({}, false) }];
    const picks = recommend(balls);
    expect(ids(picks)).toEqual([balls[0].shot.id]);
    expect(picks[0].reasons[0].text).toContain("只有這一球");
    expect(sampleNote("recommend", picks, 1)).toContain("只有 1 球可分析");
    expect(groupStats(balls)[0]).toBe("這組共 2 支影片，可分析 1 球（1 支尚未分析或沒有揮桿數據）");
  });

  it("four balls: all four are listed, each with a reason, video-only reasons say so", () => {
    const balls = [ball({ ratio: 3.0 }), ball({ ratio: 2.4 }), ball({ ratio: 3.4 }), ball({ ratio: 3.1 })];
    const picks = recommend(balls);
    expect(picks).toHaveLength(4);
    expect(new Set(ids(picks)).size).toBe(4);
    expect(picks.every((p) => p.reasons.length > 0)).toBe(true);
    // 最接近 3:1 的是第 1 球；和中位數（3.05）差最多的是第 2 球
    expect(picks.find((p) => p.id === balls[0].shot.id)?.reasons.map((r) => r.text)).toContain("節奏最接近 3 : 1");
    expect(picks.find((p) => p.id === balls[1].shot.id)?.reasons.map((r) => r.text)).toContain("節奏和這組差最多");
    expect(picks.flatMap((p) => p.reasons).filter((r) => r.text.startsWith("節奏")).every((r) => r.source === "影片觀察")).toBe(true);
  });

  it("five balls: exactly five, no duplicates", () => {
    const balls = [3.0, 2.2, 3.6, 2.9, 3.2].map((r, i) => ball({ ratio: r, clubSpeed: 80 + i, speedMeasured: false }));
    const picks = recommend(balls);
    expect(picks).toHaveLength(5);
    expect(new Set(ids(picks)).size).toBe(5);
    expect(picks.flatMap((p) => p.reasons).find((r) => r.text === "桿頭速度最快")?.source).toBe("影片估計");
  });

  it("more than five balls: at most five, simulator data drives the reasons", () => {
    const launch = [0.5, -7, 3, -2, 1.5, 6, -1, 2.5];
    const carry = [150, 132, 148, 151, 155, 140, 149, 147];
    const balls = launch.map((l, i) => ball({ launchH: l, carry: carry[i], clubSpeed: 85 + i, speedMeasured: true, ratio: 3 }));
    const picks = recommend(balls);
    expect(picks).toHaveLength(MAX_PICK);
    const reasonOf = (i: number) => picks.find((p) => p.id === balls[i].shot.id)?.reasons.map((r) => r.text) ?? [];
    expect(reasonOf(0)).toContain("出球方向最正");
    expect(reasonOf(1)).toContain("出球方向偏差最明顯");
    expect(reasonOf(4)).toContain("飛得最遠");
    expect(reasonOf(7)).toContain("桿頭速度最快");
    expect(picks.flatMap((p) => p.reasons).find((r) => r.text === "出球方向最正")?.source).toBe("模擬器數據");
    expect(picks.flatMap((p) => p.reasons).find((r) => r.text === "桿頭速度最快")?.source).toBe("模擬器數據");
  });

  it("random pick: up to five distinct usable balls, can be repeated with a fixed sequence", () => {
    const balls = [...Array(8)].map(() => ball({ ratio: 3 })).concat([{ shot: shot({}, false) }]);
    let i = 0;
    const seq = [0.1, 0.9, 0.4, 0.7, 0.2, 0.5, 0.3, 0.8];
    const picks = randomPick(balls, () => seq[i++ % seq.length]);
    expect(picks).toHaveLength(5);
    expect(new Set(ids(picks)).size).toBe(5);
    expect(ids(picks)).not.toContain(balls[8].shot.id);
    expect(picks.every((p) => p.reasons[0].source === "隨機")).toBe(true);
    expect(randomPick(balls.slice(0, 3))).toHaveLength(3);
  });

  it("any picked ball can be replaced, and the note says how many were swapped", () => {
    const balls = [...Array(7)].map((_, k) => ball({ ratio: 2.5 + k * 0.2 }));
    const picks = recommend(balls);
    const out = balls.find((b) => !ids(picks).includes(b.shot.id))!;
    const next = replacePick(picks, picks[2].id, out.shot.id);
    expect(next[2].id).toBe(out.shot.id);
    expect(next[2].reasons[0].text).toBe("你換上的球");
    expect(next).toHaveLength(picks.length);
    // 換成已經在裡面的球：不變
    expect(replacePick(next, next[0].id, next[1].id)).toBe(next);
    expect(sampleNote("recommend", next, 7)).toContain("其中 1 球是你換的");
  });

  it("manual picking stops at five", () => {
    const balls = [...Array(6)].map(() => ball({ ratio: 3 }));
    let picks: ReturnType<typeof togglePick> = [];
    for (const b of balls) picks = togglePick(picks, b.shot.id);
    expect(picks).toHaveLength(5);
    picks = togglePick(picks, balls[0].shot.id);
    expect(ids(picks)).not.toContain(balls[0].shot.id);
  });

  it("a saved choice drops deleted or unusable balls", () => {
    const balls = [ball({ ratio: 3 }), ball({ ratio: 2.8 })];
    const saved = [{ id: balls[0].shot.id, reasons: [] }, { id: "deleted", reasons: [] }, { id: balls[0].shot.id, reasons: [] }];
    expect(ids(validPicks(saved, balls))).toEqual([balls[0].shot.id]);
  });
});

describe("five-ball practice: whole-group statistics", () => {
  it("counts every usable ball and names the denominator for each number", () => {
    const balls: PracticeBall[] = [
      ball({ ratio: 3.0, launchH: 4, carry: 150, clubSpeed: 86, speedMeasured: true }),
      ball({ ratio: 2.6, launchH: 5, carry: 140, clubSpeed: 84, speedMeasured: true }),
      ball({ ratio: 3.2, launchH: -1 }),
      ball({ ratio: 2.8, clubSpeed: 80, speedMeasured: false }),
      ball({ ratio: 3.4 }),
      ball({ ratio: 3.0, launchH: 3.5 }),
      { shot: shot({}, false) },
    ];
    const s = groupStats(balls);
    expect(s[0]).toBe("這組共 7 支影片，可分析 6 球（1 支尚未分析或沒有揮桿數據）");
    expect(s).toContain("有節奏數據的 6 球：平均 3.0 : 1（2.6–3.4）");
    expect(s).toContain("有桿頭速度的 3 球：平均 83 mph（2 球實測、1 球影片估計）");
    expect(s).toContain("有模擬器 Carry 的 2 球：平均 145 碼，最遠和最近差 10 碼");
    expect(s).toContain("有出球方向數據的 4 球中，3 球偏右、1 球大致正（左右 2° 內）");
  });

  it("no usable ball gives no picks and an explanation", () => {
    const balls = [{ shot: shot({}, false) }];
    expect(recommend(balls)).toEqual([]);
    expect(randomPick(balls)).toEqual([]);
    expect(sampleNote("recommend", [], 0)).toBe("這組還沒有可以分析的球。");
  });
});
