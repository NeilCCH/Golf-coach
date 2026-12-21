import { describe, expect, it } from "vitest";
import {
  DEFAULT_PARS, holeNumber, isGir, knownCourses, lastPars, newRound, roundInsights, roundStats, roundText, scoreName, toParText,
  type HoleScore, type Round,
} from "../src/round/score";

function played(round: Round, holes: Partial<HoleScore>[]): Round {
  return { ...round, scores: round.scores.map((h, i) => ({ ...h, ...(holes[i] ?? {}) })) };
}

describe("round scoring", () => {
  it("starts with default pars and remembers a course's pars", () => {
    const first = newRound("林口", 18, 1, [], 1);
    expect(first.scores.map((h) => h.par)).toEqual(DEFAULT_PARS);
    expect(DEFAULT_PARS.reduce((a, b) => a + b, 0)).toBe(72);

    const custom = { ...first, scores: first.scores.map((h, i) => ({ par: i === 0 ? 5 : h.par })) };
    const again = newRound(" 林口 ", 18, 1, [custom], 2);
    expect(again.scores[0].par).toBe(5);
    expect(again.course).toBe("林口");

    // 18 洞的紀錄給後九用
    const back = newRound("林口", 9, 10, [custom], 3);
    expect(back.startHole).toBe(10);
    expect(back.scores.map((h) => h.par)).toEqual(DEFAULT_PARS.slice(9));
    expect(holeNumber(back, 0)).toBe(10);

    // 只有前九的紀錄不能補 18 洞
    const front = newRound("新球場", 9, 1, [], 4);
    expect(lastPars([front], "新球場", 18, 1)).toBeUndefined();
    expect(knownCourses([custom, front])).toEqual(["新球場", "林口"]);
  });

  it("names scores and computes greens in regulation", () => {
    expect(scoreName({ par: 4, strokes: 3 })).toBe("小鳥");
    expect(scoreName({ par: 3, strokes: 1 })).toBe("一桿進洞");
    expect(scoreName({ par: 4, strokes: 7 })).toBe("+3");
    expect(isGir({ par: 4, strokes: 4, putts: 2 })).toBe(true);
    expect(isGir({ par: 4, strokes: 5, putts: 2 })).toBe(false);
    expect(isGir({ par: 4, strokes: 5 })).toBeUndefined();
    expect(toParText(0)).toBe("E");
    expect(toParText(-2)).toBe("-2");
  });

  it("sums a full round with front and back nine", () => {
    const r = newRound("林口", 18, 1, [], 1);
    const holes = r.scores.map((h, i): Partial<HoleScore> => ({
      strokes: h.par + (i % 3 === 0 ? 1 : 0),
      putts: i === 4 ? 3 : 2,
      fairway: h.par >= 4 ? (i % 2 ? "hit" : "left") : undefined,
      penalties: i === 7 ? 1 : undefined,
    }));
    const s = roundStats(played(r, holes));
    expect(s.played).toBe(18);
    expect(s.strokes).toBe(72 + 6);
    expect(s.toPar).toBe(6);
    expect(s.front! + s.back!).toBe(78);
    expect(s.putts).toBe(37);
    expect(s.threePutts).toBe(1);
    expect(s.fairways.total).toBe(14);
    expect(s.penalties).toBe(1);
    expect(s.dist.par + s.dist.bogey).toBe(18);
  });

  it("counts only played holes in a round in progress", () => {
    const r = newRound("林口", 18, 1, [], 1);
    const s = roundStats(played(r, [{ strokes: 5 }, { strokes: 4 }, { strokes: 4 }]));
    expect(s.played).toBe(3);
    expect(s.toPar).toBe(2);
    expect(s.front).toBeUndefined();
    expect(roundText(played(r, [{ strokes: 5 }]), "2026/12/21").split("\n")[1]).toContain("已打 1 洞");
  });

  it("suggests what to practise from the round", () => {
    const r = newRound("林口", 9, 1, [], 1);
    const holes = r.scores.map((h): Partial<HoleScore> => ({ strokes: h.par + 2, putts: 3, fairway: h.par >= 4 ? "right" : undefined }));
    const tips = roundInsights(roundStats(played(r, holes)));
    expect(tips.map((t) => t.title)).toContain("推桿掉桿");
    expect(tips.map((t) => t.title)).toContain("開球上球道太少");
    expect(tips.find((t) => t.title === "開球上球道太少")!.detail).toContain("偏右居多");
    expect(tips.length).toBeLessThanOrEqual(3);
    expect(roundInsights(roundStats(played(r, [{ strokes: 9, putts: 4 }])))).toEqual([]);
  });
});
