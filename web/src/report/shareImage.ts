import { compareItems, dayParts, shortDay, type ClubDay, type DailyReport } from "./daily";

/**
 * 把每日報告畫成一張直式圖片，用來分享到 Line（對方直接看到圖，不是一大段文字）。
 * 寬 1080；高度依內容自動決定。字體只用黑體。
 */
export const SHARE_WIDTH = 1080;
const PAD = 56;
const INNER = SHARE_WIDTH - PAD * 2;
const FONT = `"PingFang TC", "Noto Sans TC", "Microsoft JhengHei", "Heiti TC", sans-serif`;
const C = {
  bg: "#f5f4f0",
  card: "#ffffff",
  ink: "#141a2a",
  muted: "#5b6478",
  line: "#e3e5ea",
  brand: "#24365e",
  brandBg: "#e6eaf4",
  gold: "#f2c94c",
  heroSub: "#c9d1e3",
  amber: "#8a4409",
  amberBg: "#fbebdd",
};

const NO_LINE_START = /^[，。、；：！？）」』》〉,.;:!?)\]]/u;

const n0 = (v?: number) => (v === undefined ? undefined : v.toFixed(0));
const n1 = (v?: number) => (v === undefined ? undefined : v.toFixed(1));
const n2 = (v?: number) => (v === undefined ? undefined : v.toFixed(2));

/** 只量高度時不畫，量完再用同一套流程真的畫一次 */
class Painter {
  y = 0;
  constructor(readonly ctx: CanvasRenderingContext2D, public dry: boolean) {}

  font(size: number, weight = 400) {
    this.ctx.font = `${weight} ${size}px ${FONT}`;
  }

  /** 依寬度斷行（中文逐字、英數不拆字） */
  wrap(text: string, width: number): string[] {
    const tokens = text.match(/[A-Za-z0-9.+\-−%:/~～()（）]+|\s+|./gu) ?? [];
    const lines: string[] = [];
    let cur = "";
    for (const t of tokens) {
      const next = cur + t;
      // 句讀與右括號不放在行首：寧可讓這一行稍微超出一點
      if (cur && this.ctx.measureText(next).width > width && !NO_LINE_START.test(t)) {
        lines.push(cur.trimEnd());
        cur = t.trimStart();
      } else cur = next;
    }
    if (cur.trim()) lines.push(cur.trimEnd());
    return lines;
  }

  /** 寫一段字，回傳用掉的高度 */
  text(text: string, x: number, width: number, size: number, color: string, weight = 400, lineHeight = 1.5): number {
    this.font(size, weight);
    const lines = this.wrap(text, width);
    const step = size * lineHeight;
    if (!this.dry) {
      this.ctx.fillStyle = color;
      this.ctx.textBaseline = "alphabetic";
      lines.forEach((l, i) => this.ctx.fillText(l, x, this.y + size * 1.05 + i * step));
    }
    return lines.length * step;
  }

  rect(x: number, y: number, w: number, h: number, r: number, color: string) {
    if (this.dry) return;
    this.ctx.fillStyle = color;
    this.ctx.beginPath();
    this.ctx.roundRect(x, y, w, h, r);
    this.ctx.fill();
  }

  /** 卡片：先量內容高度，再畫底、再畫內容 */
  card(color: string, body: () => void, padding = 40) {
    const top = this.y;
    const height = measure(this, top + padding, body) - top + padding;
    this.rect(PAD, top, INNER, height, 28, color);
    this.y = top + padding;
    body();
    this.y = top + height;
  }
}

/** 從 startY 開始「只量不畫」跑一次 body，回傳結束的 y；跑完 Painter 回到原狀 */
function measure(p: Painter, startY: number, body: () => void): number {
  const saved = { y: p.y, dry: p.dry };
  p.dry = true;
  p.y = startY;
  body();
  const end = p.y;
  p.dry = saved.dry;
  p.y = saved.y;
  return end;
}

/** 一格數字：標籤在上、數字在下 */
interface Metric {
  label: string;
  value: string;
  unit?: string;
}

function clubMetrics(c: ClubDay): Metric[] {
  const out: Metric[] = [];
  const push = (label: string, value: string | undefined, unit?: string) => value !== undefined && out.push({ label, value, unit });
  push("Carry", n0(c.sim?.carry), "碼");
  push("桿頭速度", n1(c.sim?.clubSpeed), "mph");
  push("擊球效率", n2(c.sim?.smash));
  push("遠近落差", n0(c.sim?.carrySpread), "碼");
  if (c.video?.tempo) push("節奏", `${c.video.tempo.ratio.toFixed(1)}:1`);
  if (!c.sim?.carry && c.video?.estimatedCarry) push("估計 Carry", `${n0(c.video.estimatedCarry.lo)}–${n0(c.video.estimatedCarry.hi)}`, "碼");
  return out.slice(0, 4);
}

function paint(p: Painter, report: DailyReport) {
  const parts = dayParts(report.day);

  // 頂部：日期與今天的量
  const heroTop = p.y;
  p.y = heroTop + 64;
  const heroBody = () => {
    p.y += p.text("每日練習報告", PAD, INNER, 30, C.gold, 700, 1.3) + 12;
    p.font(120, 700);
    if (!p.dry) {
      p.ctx.fillStyle = "#fff";
      p.ctx.fillText(parts.big, PAD, p.y + 112);
    }
    const bigW = p.ctx.measureText(parts.big).width;
    p.font(34, 400);
    if (!p.dry) {
      p.ctx.fillStyle = C.heroSub;
      p.ctx.fillText(parts.sub, PAD + bigW + 24, p.y + 110);
    }
    p.y += 150;
    const stats: [string, number, string][] = [["模擬器", report.simSessions, "場"], ["球數", report.simShots, "球"], ["影片", report.videoCount, "支"]];
    const w = (INNER - 32) / 3;
    stats.forEach(([label, value, unit], i) => {
      const x = PAD + i * (w + 16);
      p.rect(x, p.y, w, 140, 20, "rgba(255,255,255,0.09)");
      if (p.dry) return;
      p.font(28, 400);
      p.ctx.fillStyle = C.heroSub;
      p.ctx.fillText(label, x + 28, p.y + 48);
      p.font(60, 700);
      p.ctx.fillStyle = "#fff";
      p.ctx.fillText(String(value), x + 28, p.y + 116);
      const vw = p.ctx.measureText(String(value)).width;
      p.font(28, 400);
      p.ctx.fillStyle = C.heroSub;
      p.ctx.fillText(unit, x + 36 + vw, p.y + 116);
    });
    p.y += 140;
  };
  const heroEnd = measure(p, heroTop + 64, heroBody) + 72;
  p.rect(0, heroTop, SHARE_WIDTH, heroEnd - heroTop, 0, C.brand);
  heroBody();
  p.y = heroEnd + 36;

  // 今日總評
  if (report.summary.length) {
    p.card(C.card, () => {
      p.y += p.text("今日總評", PAD + 40, INNER - 80, 34, C.brand, 700, 1.3) + 16;
      report.summary.forEach((l) => (p.y += p.text(l, PAD + 40, INNER - 80, 32, C.ink, 400, 1.55) + 8));
    });
    p.y += 28;
  }

  // 今天最該先改
  if (report.focus) {
    const f = report.focus;
    p.card(C.amberBg, () => {
      p.y += p.text("今天最該先改", PAD + 40, INNER - 80, 28, C.amber, 700, 1.3) + 10;
      p.y += p.text(f.title, PAD + 40, INNER - 80, 40, C.ink, 700, 1.35) + 6;
      const name = report.clubs.find((c) => c.club === f.club)?.name;
      if (name) p.y += p.text(name, PAD + 40, INNER - 80, 28, C.amber, 400, 1.4) + 6;
      if (f.how) p.y += p.text(`下次練習：${f.how}`, PAD + 40, INNER - 80, 30, C.ink, 400, 1.55);
    });
    p.y += 28;
  }

  // 每支桿
  for (const c of report.clubs) {
    p.card(C.card, () => {
      const x = PAD + 40;
      const w = INNER - 80;
      const counts = [c.sim && `模擬器 ${c.sim.shots} 球`, c.video && `影片 ${c.video.count} 支`].filter(Boolean).join("・");
      p.font(42, 700);
      if (!p.dry) {
        p.ctx.fillStyle = C.ink;
        p.ctx.fillText(c.name, x, p.y + 44);
        p.font(26, 400);
        p.ctx.fillStyle = C.muted;
        const cw = p.ctx.measureText(counts).width;
        p.ctx.fillText(counts, x + w - cw, p.y + 42);
      }
      p.y += 70;
      const metrics = clubMetrics(c);
      if (metrics.length) {
        const gap = 14;
        const mw = (w - gap * (metrics.length - 1)) / metrics.length;
        metrics.forEach((m, i) => {
          const mx = x + i * (mw + gap);
          p.rect(mx, p.y, mw, 120, 18, C.brandBg);
          if (p.dry) return;
          p.font(24, 400);
          p.ctx.fillStyle = C.muted;
          p.ctx.fillText(m.label, mx + 22, p.y + 40);
          p.font(46, 700);
          p.ctx.fillStyle = C.brand;
          p.ctx.fillText(m.value, mx + 22, p.y + 98);
          if (m.unit) {
            const vw = p.ctx.measureText(m.value).width;
            p.font(24, 400);
            p.ctx.fillStyle = C.muted;
            p.ctx.fillText(m.unit, mx + 28 + vw, p.y + 98);
          }
        });
        p.y += 140;
      }
      const compare = compareItems(c);
      if (compare.length && c.previous) {
        const text = `比上次（${shortDay(c.previous.day)}）  ` +
          compare.map((it) => `${it.label} ${it.text}${it.better === true ? " ▲" : it.better === false ? " ▼" : ""}`).join("　");
        p.y += p.text(text, x, w, 28, C.muted, 400, 1.5) + 10;
      }
      if (c.sim?.ballFlight) p.y += p.text(`球路：${c.sim.ballFlight}`, x, w, 28, C.muted, 400, 1.5) + 10;
      const top = c.coach[0];
      if (top) {
        p.y += 6;
        const bodyStart = p.y;
        const tip = () => {
          p.y += p.text(top.title, x + 28, w - 56, 32, C.ink, 700, 1.4) + 4;
          if (top.drill.length) p.y += p.text(`練習：${top.drill[0]}`, x + 28, w - 56, 28, C.ink, 400, 1.55);
        };
        const end = measure(p, bodyStart + 24, tip) + 24;
        p.rect(x, bodyStart, w, end - bodyStart, 18, top.severity === "high" || top.severity === "medium" ? C.amberBg : C.brandBg);
        p.y = bodyStart + 24;
        tip();
        p.y = end;
      }
    }, 36);
    p.y += 28;
  }

  // 下次練習菜單
  if (report.menu.length) {
    p.card(C.card, () => {
      const x = PAD + 40;
      const w = INNER - 80;
      p.y += p.text("下次練習菜單", x, w, 34, C.brand, 700, 1.3) + 16;
      report.menu.forEach((m, i) => {
        p.y += p.text(`${i + 1}. ${m.title}${m.balls ? `（${m.balls}）` : ""}`, x, w, 32, C.ink, 700, 1.45);
        p.y += p.text(m.detail, x + 34, w - 34, 28, C.muted, 400, 1.5) + 14;
      });
    });
    p.y += 28;
  }

  p.y += p.text("高球教練・每日練習報告", PAD, INNER, 26, C.muted, 400, 1.4) + 48;
}

/** 畫出整張報告圖 */
export function drawReportImage(report: DailyReport, scale = 1): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = SHARE_WIDTH;
  canvas.height = 10;
  const ctx = canvas.getContext("2d")!;
  const dry = new Painter(ctx, true);
  paint(dry, report);
  canvas.width = SHARE_WIDTH * scale;
  canvas.height = Math.ceil(dry.y * scale);
  const real = canvas.getContext("2d")!;
  real.scale(scale, scale);
  real.fillStyle = C.bg;
  real.fillRect(0, 0, SHARE_WIDTH, dry.y);
  paint(new Painter(real, false), report);
  return canvas;
}

export async function reportImageFile(report: DailyReport): Promise<File> {
  const canvas = drawReportImage(report);
  const blob = await new Promise<Blob>((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error("圖片產生失敗"))), "image/png"));
  return new File([blob], `練習報告-${report.day}.png`, { type: "image/png" });
}
