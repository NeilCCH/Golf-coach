import { describe, expect, it } from "vitest";
import { drawReportImage } from "../src/report/shareImage";
import type { DailyReport } from "../src/report/daily";

/** 測試環境沒有真的畫布：用會記錄文字的假畫布，檢查內容與斷行 */
function fakeCanvas() {
  const texts: string[] = [];
  const ctx = {
    font: "",
    fillStyle: "",
    textBaseline: "",
    measureText: (t: string) => ({ width: [...t].length * 30 }),
    fillText: (t: string) => texts.push(t),
    fillRect: () => undefined,
    beginPath: () => undefined,
    roundRect: () => undefined,
    fill: () => undefined,
    scale: () => undefined,
  };
  const canvas = { width: 0, height: 0, getContext: () => ctx };
  return { canvas, texts };
}

const report: DailyReport = {
  day: "2026-12-24",
  videoCount: 1,
  simSessions: 1,
  simShots: 8,
  summary: ["今天練了 1 支桿。"],
  focus: { club: "1 號木", title: "打點偏低", how: "Tee 插高一點" },
  clubs: [{
    club: "1 號木", name: "1 號木桿",
    sim: { sessions: 1, shots: 8, clubSpeed: 100.2, smash: 1.41, carry: 211, carrySpread: 12, issues: [] },
    history: { shots: 8 }, coach: [], equipment: [],
  }],
  menu: [{ title: "暖身", detail: "挖起桿七成力", balls: "10 球" }],
};

describe("report share image", () => {
  it("draws the date, numbers and sections", () => {
    const { canvas, texts } = fakeCanvas();
    const orig = globalThis.document;
    (globalThis as { document?: unknown }).document = { createElement: () => canvas };
    try {
      const out = drawReportImage(report) as unknown as { width: number; height: number };
      expect(out.width).toBe(1080);
      expect(out.height).toBeGreaterThan(1000);
    } finally {
      (globalThis as { document?: unknown }).document = orig;
    }
    const all = texts.join("\n");
    for (const t of ["每日練習報告", "12.24", "今日總評", "今天最該先改", "1 號木桿", "211", "100.2", "1.41", "下次練習菜單"]) {
      expect(all).toContain(t);
    }
    // 行首不會出現右括號或句號
    expect(texts.some((t) => /^[）。，」]/.test(t))).toBe(false);
  });
});
