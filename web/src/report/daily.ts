import { effectiveTempo, withEffectiveTempo } from "../analysis/tempo";
import { clubDisplayName, clubOrder } from "../clubs";
import { ruleCoach } from "../coach/rules";
import { analyzeSession } from "../sim/diagnose";
import { activeShots, average, withDerived, type SimSession, type SimShot } from "../sim/types";
import { estimateSpeed } from "../speed/estimate";
import type { ShotRecord } from "../types";

/** 當地日期「2026-12-16」 */
export function dayKey(t: number): string {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** 有練習紀錄的日子，新的在前 */
export function practiceDays(shots: ShotRecord[], sims: SimSession[]): string[] {
  const days = new Set([...shots.map((s) => dayKey(s.createdAt)), ...sims.filter((s) => activeShots(s).length).map((s) => dayKey(s.createdAt))]);
  return [...days].sort().reverse();
}

export function dayLabel(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  const date = new Date(y, m - 1, d);
  return `${y}/${m}/${d}（${date.toLocaleDateString("zh-TW", { weekday: "short" })}）`;
}

export interface Distance {
  carry?: number;
  total?: number;
  /** 有 Carry 的球數 */
  shots: number;
  clubSpeed?: number;
  ballSpeed?: number;
  smash?: number;
}

export interface ClubDay {
  club: string;
  name: string;
  sim?: {
    sessions: number;
    shots: number;
    clubSpeed?: number;
    ballSpeed?: number;
    smash?: number;
    carry?: number;
    /** Carry 最遠與最近差幾碼 */
    carrySpread?: number;
    total?: number;
    ballFlight?: string;
    issues: string[];
  };
  video?: {
    count: number;
    tempo?: { backswing: number; downswing: number; ratio: number; device: number; video: number };
    /** 影片估計的 Carry（換算，只當參考） */
    estimatedCarry?: { lo: number; hi: number; n: number };
    headlines: { text: string; count: number }[];
  };
  /** 這支桿累積到這一天的模擬器平均距離（含這一天） */
  history: Distance;
}

export interface DailyReport {
  day: string;
  videoCount: number;
  simSessions: number;
  simShots: number;
  clubs: ClubDay[];
  /** 今天最該先改的一件事 */
  focus?: { club: string; title: string; how?: string };
}

/** 不算「問題」的教練結論 */
const NOT_ISSUE = ["正常範圍", "需要重拍"];

function simShotsOf(sessions: SimSession[]): SimShot[] {
  return sessions.flatMap((s) => activeShots(s).map(withDerived));
}

function distanceOf(shots: SimShot[]): Distance {
  return {
    carry: average(shots, "carry"),
    total: average(shots, "total"),
    shots: shots.filter((s) => s.carry !== undefined).length,
    clubSpeed: average(shots, "clubSpeed"),
    ballSpeed: average(shots, "ballSpeed"),
    smash: average(shots, "smash"),
  };
}

export function buildDailyReport(
  day: string,
  allShots: ShotRecord[],
  allSims: SimSession[],
  profileDriverCarry?: string,
): DailyReport {
  const shots = allShots.filter((s) => dayKey(s.createdAt) === day);
  const sims = allSims.filter((s) => dayKey(s.createdAt) === day && activeShots(s).length > 0);
  const clubs = [...new Set([...shots.map((s) => s.setup.club), ...sims.map((s) => s.club)])].sort((a, b) => clubOrder(a) - clubOrder(b));
  const dayEnd = new Date(`${day}T23:59:59.999`).getTime();

  let focus: DailyReport["focus"];
  let focusWeight = 0;

  const clubDays = clubs.map((club): ClubDay => {
    const out: ClubDay = {
      club,
      name: clubDisplayName(club),
      history: distanceOf(simShotsOf(allSims.filter((s) => s.club === club && s.createdAt <= dayEnd))),
    };

    const clubSims = sims.filter((s) => s.club === club);
    if (clubSims.length) {
      const simShots = simShotsOf(clubSims);
      const carries = simShots.map((s) => s.carry).filter((v): v is number => v !== undefined);
      const analyses = clubSims.map((s) => analyzeSession(s));
      // 問題依出現的場次數排序，嚴重的在前
      const issueCount = new Map<string, { n: number; high: boolean; advice?: string }>();
      for (const a of analyses) {
        for (const d of a.diagnoses) {
          const e = issueCount.get(d.title) ?? { n: 0, high: false, advice: d.advice[0] };
          e.n++;
          e.high ||= d.severity === "high";
          issueCount.set(d.title, e);
        }
      }
      const issues = [...issueCount.entries()].sort((a, b) => Number(b[1].high) - Number(a[1].high) || b[1].n - a[1].n);
      out.sim = {
        sessions: clubSims.length,
        shots: simShots.length,
        clubSpeed: average(simShots, "clubSpeed"),
        ballSpeed: average(simShots, "ballSpeed"),
        smash: average(simShots, "smash"),
        carry: average(simShots, "carry"),
        carrySpread: carries.length >= 2 ? Math.max(...carries) - Math.min(...carries) : undefined,
        total: average(simShots, "total"),
        ballFlight: analyses.find((a) => a.ballFlight)?.ballFlight,
        issues: issues.slice(0, 3).map(([t]) => t),
      };
      // 模擬器實測的問題優先當今天的重點（高嚴重度、球數多的那支桿）
      const top = issues[0];
      if (top) {
        const weight = (top[1].high ? 1000 : 500) + simShots.length;
        if (weight > focusWeight) {
          focusWeight = weight;
          focus = { club, title: top[0], how: top[1].advice };
        }
      }
    }

    const clubVideos = shots.filter((s) => s.setup.club === club);
    if (clubVideos.length) {
      const tempos = clubVideos.map((s) => effectiveTempo(s, allShots)).filter((t) => t !== undefined);
      const headlineCount = new Map<string, { n: number; drill?: string }>();
      const estimates: { lo: number; hi: number }[] = [];
      for (const s of clubVideos) {
        if (!s.metrics) continue;
        const coach = s.coach ?? ruleCoach(s.setup, withEffectiveTempo(s.metrics, effectiveTempo(s, allShots)), s.simLink);
        const e = headlineCount.get(coach.headline) ?? { n: 0, drill: coach.drill };
        e.n++;
        headlineCount.set(coach.headline, e);
        const carry = estimateSpeed(s, allShots, allSims, profileDriverCarry)?.carry;
        if (carry) estimates.push(carry);
      }
      const headlines = [...headlineCount.entries()].sort((a, b) => b[1].n - a[1].n);
      out.video = {
        count: clubVideos.length,
        tempo: tempos.length
          ? {
              backswing: tempos.reduce((a, t) => a + t.backswing, 0) / tempos.length,
              downswing: tempos.reduce((a, t) => a + t.downswing, 0) / tempos.length,
              ratio: tempos.reduce((a, t) => a + t.backswing, 0) / tempos.reduce((a, t) => a + t.downswing, 0),
              device: tempos.filter((t) => t.source === "device").length,
              video: tempos.filter((t) => t.source !== "device").length,
            }
          : undefined,
        estimatedCarry: estimates.length
          ? {
              lo: estimates.reduce((a, r) => a + r.lo, 0) / estimates.length,
              hi: estimates.reduce((a, r) => a + r.hi, 0) / estimates.length,
              n: estimates.length,
            }
          : undefined,
        headlines: headlines.map(([text, v]) => ({ text, count: v.n })),
      };
      const top = headlines.find(([t]) => !NOT_ISSUE.some((x) => t.includes(x)));
      if (top) {
        const weight = 100 * top[1].n + clubVideos.length;
        if (weight > focusWeight) {
          focusWeight = weight;
          focus = { club, title: top[0], how: top[1].drill };
        }
      }
    }
    return out;
  });

  return {
    day,
    videoCount: shots.length,
    simSessions: sims.length,
    simShots: simShotsOf(sims).length,
    clubs: clubDays,
    focus,
  };
}

const n0 = (v: number) => v.toFixed(0);

/** 報告抬頭用：「2026 年・星期三」與「12.16」 */
export function dayParts(day: string): { big: string; sub: string } {
  const [y, m, d] = day.split("-").map(Number);
  const week = new Date(y, m - 1, d).toLocaleDateString("zh-TW", { weekday: "long" });
  return { big: `${m}.${String(d).padStart(2, "0")}`, sub: `${y} 年・${week}` };
}

/** 今天平均 Carry 比累積平均多幾碼（累積有比今天更多球才算） */
export function carryDelta(c: ClubDay): number | undefined {
  if (c.sim?.carry === undefined || c.history.carry === undefined || c.history.shots <= c.sim.shots) return undefined;
  return Math.round(c.sim.carry - c.history.carry);
}

/** 節奏來源一句話 */
export function tempoSource(t: NonNullable<ClubDay["video"]>["tempo"]): string {
  if (!t) return "";
  if (t.device && t.video) return `自填設備 ${t.device} 支、影片量測 ${t.video} 支`;
  return t.device ? "自填設備數據（以此為準）" : "影片量測";
}

/** 動作重點：影片教練結論 + 模擬器看到的問題，最多 4 條 */
export function keyPoints(c: ClubDay): string[] {
  const pts = [
    ...(c.video?.headlines ?? []).filter((h) => !NOT_ISSUE.some((x) => h.text.includes(x))).map((h) => (h.count > 1 ? `${h.text} ×${h.count}` : h.text)),
    ...(c.sim?.issues ?? []),
  ];
  return [...new Set(pts)].slice(0, 4);
}

/** 一支桿的距離摘要：「今天 Carry 205 碼（Total 228）・累積平均 Carry 201 碼（32 球）」 */
export function distanceLines(c: ClubDay): string[] {
  const lines: string[] = [];
  if (c.sim?.carry !== undefined) {
    lines.push(
      `今天平均 Carry ${n0(c.sim.carry)} 碼${c.sim.total !== undefined ? `、Total ${n0(c.sim.total)} 碼` : ""}${c.sim.carrySpread !== undefined ? `（最遠最近差 ${n0(c.sim.carrySpread)} 碼）` : ""}・模擬器實測`,
    );
  } else if (c.video?.estimatedCarry) {
    const e = c.video.estimatedCarry;
    lines.push(`今天估計 Carry 約 ${n0(e.lo)}–${n0(e.hi)} 碼・影片換算（${e.n} 支），僅供參考`);
  }
  if (c.history.carry !== undefined && c.history.shots > (c.sim?.shots ?? 0)) {
    lines.push(`這支桿累積平均 Carry ${n0(c.history.carry)} 碼${c.history.total !== undefined ? `、Total ${n0(c.history.total)} 碼` : ""}（模擬器 ${c.history.shots} 球）`);
  }
  return lines;
}

/** 純文字版（分享到 Line、複製用） */
export function reportText(r: DailyReport): string {
  const out: string[] = [];
  out.push(`⛳ 練習報告 ${dayLabel(r.day)}`);
  const parts = [r.videoCount && `揮桿影片 ${r.videoCount} 支`, r.simSessions && `模擬器 ${r.simSessions} 場 ${r.simShots} 球`].filter(Boolean);
  out.push(`${parts.join("・")}｜球桿：${r.clubs.map((c) => c.name).join("、")}`);
  if (r.focus) {
    out.push("", `【今天最該先改】${r.focus.title}（${clubDisplayName(r.focus.club)}）`);
    if (r.focus.how) out.push(`下次練習：${r.focus.how}`);
  }
  for (const c of r.clubs) {
    out.push("", `■ ${c.name}`);
    for (const d of distanceLines(c)) out.push(`・${d}`);
    if (c.sim) {
      const s = c.sim;
      const nums = [
        s.clubSpeed !== undefined && `桿速 ${n0(s.clubSpeed)} mph`,
        s.ballSpeed !== undefined && `球速 ${n0(s.ballSpeed)} mph`,
        s.smash !== undefined && `Smash ${s.smash.toFixed(2)}`,
      ].filter(Boolean);
      if (nums.length) out.push(`・模擬器 ${s.shots} 球：${nums.join("、")}`);
      if (s.ballFlight) out.push(`・主要球路：${s.ballFlight}`);
      if (s.issues.length) out.push(`・模擬器看到的問題：${s.issues.join("；")}`);
    }
    if (c.video) {
      const v = c.video;
      if (v.tempo) {
        const src = v.tempo.device && v.tempo.video ? `自填設備 ${v.tempo.device} 支、影片 ${v.tempo.video} 支` : v.tempo.device ? "自填設備數據" : "影片估計";
        out.push(`・揮桿影片 ${v.count} 支：節奏 ${v.tempo.ratio.toFixed(1)} : 1（上桿 ${v.tempo.backswing.toFixed(2)} 秒／下桿 ${v.tempo.downswing.toFixed(2)} 秒，${src}）`);
      } else {
        out.push(`・揮桿影片 ${v.count} 支（尚未分析）`);
      }
      if (v.headlines.length) out.push(`・動作重點：${v.headlines.slice(0, 3).map((h) => (h.count > 1 ? `${h.text} ×${h.count}` : h.text)).join("；")}`);
    }
  }
  out.push("", "—— 高球教練 App");
  return out.join("\n");
}
