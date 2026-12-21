import { effectiveTempo, withEffectiveTempo } from "../analysis/tempo";
import { clubDisplayName, clubOrder } from "../clubs";
import { ruleCoach } from "../coach/rules";
import { analyzeSession, type Diagnosis, type EquipmentNote, type Severity } from "../sim/diagnose";
import { idealRange } from "../sim/ranges";
import { activeShots, average, withDerived, type SimSession, type SimShot } from "../sim/types";
import { estimateSpeed } from "../speed/estimate";
import type { CoachFeedback, ShotRecord } from "../types";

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

/** 一條教練回饋：問題、證據、練習方法、下次檢查的目標 */
export interface CoachItem {
  title: string;
  /** 模擬器診斷代號（例如 out-to-in），用來對應練習任務的複測指標 */
  ruleId?: string;
  source: "模擬器" | "影片";
  severity?: Severity;
  evidence: string[];
  drill: string[];
  target?: string;
  /** 今天幾場／幾支影片出現 */
  count: number;
}

/** 這支桿上一次練習的數字，用來比進步 */
export interface Previous {
  day: string;
  carry?: number;
  smash?: number;
  carrySpread?: number;
  ratio?: number;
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
  /** 教練回饋，重要的在前，最多 3 條 */
  coach: CoachItem[];
  /** 器材建議（模擬器診斷） */
  equipment: EquipmentNote[];
  /** 這支桿上一次練習 */
  previous?: Previous;
}

export interface MenuStep {
  title: string;
  detail: string;
  balls?: string;
}

export interface DailyReport {
  day: string;
  videoCount: number;
  simSessions: number;
  simShots: number;
  clubs: ClubDay[];
  /** 今天最該先改的一件事 */
  focus?: { club: string; title: string; how?: string };
  /** 今日總評（兩三句） */
  summary: string[];
  /** 下次練習菜單 */
  menu: MenuStep[];
}

/** 不算「問題」的教練結論 */
const NOT_ISSUE = ["正常範圍", "需要重拍"];
const isIssue = (title: string) => !NOT_ISSUE.some((x) => title.includes(x));

/** 模擬器每種問題，下次要看的數字 */
export function simTarget(id: string, today: { smash?: number; club: string; clubSpeed?: number }): string | undefined {
  const smashMin = idealRange("smash", today.club, today.clubSpeed)?.min;
  switch (id) {
    case "low-strike":
      return `擊球效率 ${smashMin ? `≥ ${smashMin.toFixed(2)}` : "回到理想範圍"}，後旋比今天少 300 rpm 以上`;
    case "high-strike":
      return "起飛角和後旋回到理想範圍";
    case "out-to-in":
    case "open-face":
    case "in-to-out":
    case "closed-face":
      return "出球方向平均在左右 2° 內、旋轉軸在 3° 內";
    case "low-smash":
      return today.smash !== undefined ? `擊球效率從 ${today.smash.toFixed(2)} 提高到 ${(today.smash + 0.03).toFixed(2)} 以上` : "擊球效率提高 0.03 以上";
    case "negative-aoa":
      return "入射角回到 0° 以上（理想 +2° ～ +5°）";
    case "consistency":
      return "Carry 最遠最近差 15 碼內、出球方向差 4° 內";
    case "tempo":
      return "節奏比回到 2.5 ～ 3.5 : 1";
  }
  return undefined;
}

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

function carrySpreadOf(shots: SimShot[]): number | undefined {
  const carries = shots.map((s) => s.carry).filter((v): v is number => v !== undefined);
  return carries.length >= 2 ? Math.max(...carries) - Math.min(...carries) : undefined;
}

function tempoOf(videos: ShotRecord[], allShots: ShotRecord[]): NonNullable<ClubDay["video"]>["tempo"] {
  const tempos = videos.map((s) => effectiveTempo(s, allShots)).filter((t) => t !== undefined);
  if (!tempos.length) return undefined;
  const back = tempos.reduce((a, t) => a + t.backswing, 0);
  const down = tempos.reduce((a, t) => a + t.downswing, 0);
  const device = tempos.filter((t) => t.source === "device").length;
  return { backswing: back / tempos.length, downswing: down / tempos.length, ratio: back / down, device, video: tempos.length - device };
}

/** 這支桿在這一天之前最近一次練習 */
function previousOf(club: string, day: string, allShots: ShotRecord[], allSims: SimSession[]): Previous | undefined {
  const sims = allSims.filter((s) => s.club === club && activeShots(s).length > 0 && dayKey(s.createdAt) < day);
  const vids = allShots.filter((s) => s.setup.club === club && dayKey(s.createdAt) < day);
  const days = [...sims.map((s) => dayKey(s.createdAt)), ...vids.map((s) => dayKey(s.createdAt))].sort();
  const last = days[days.length - 1];
  if (!last) return undefined;
  const shots = simShotsOf(sims.filter((s) => dayKey(s.createdAt) === last));
  const tempo = tempoOf(vids.filter((s) => dayKey(s.createdAt) === last), allShots);
  return {
    day: last,
    carry: average(shots, "carry"),
    smash: average(shots, "smash"),
    carrySpread: carrySpreadOf(shots),
    ratio: tempo?.ratio,
  };
}

export function buildDailyReport(
  day: string,
  allShots: ShotRecord[],
  allSims: SimSession[],
  profileDriverCarry?: string,
): DailyReport {
  const shots = allShots.filter((s) => dayKey(s.createdAt) === day);
  const sims = allSims.filter((s) => dayKey(s.createdAt) === day && activeShots(s).length > 0).sort((a, b) => a.createdAt - b.createdAt);
  const clubs = [...new Set([...shots.map((s) => s.setup.club), ...sims.map((s) => s.club)])].sort((a, b) => clubOrder(a) - clubOrder(b));
  const dayEnd = new Date(`${day}T23:59:59.999`).getTime();

  let focus: DailyReport["focus"];
  let focusWeight = 0;

  const clubDays = clubs.map((club): ClubDay => {
    const out: ClubDay = {
      club,
      name: clubDisplayName(club),
      history: distanceOf(simShotsOf(allSims.filter((s) => s.club === club && s.createdAt <= dayEnd))),
      coach: [],
      equipment: [],
      previous: previousOf(club, day, allShots, allSims),
    };

    const clubSims = sims.filter((s) => s.club === club);
    if (clubSims.length) {
      const simShots = simShotsOf(clubSims);
      const analyses = clubSims.map((s) => analyzeSession(s));
      // 同一個問題出現在幾場；證據用最後一場的
      const issueCount = new Map<string, { n: number; high: boolean; d: Diagnosis; first: number }>();
      let seen = 0;
      for (const a of analyses) {
        for (const d of a.diagnoses) {
          const e = issueCount.get(d.title) ?? { n: 0, high: false, d, first: seen };
          e.n++;
          e.high ||= d.severity === "high";
          e.d = d;
          issueCount.set(d.title, e);
          seen++;
        }
        for (const note of a.equipment) {
          if (!out.equipment.some((e) => e.text === note.text)) out.equipment.push(note);
        }
      }
      const issues = [...issueCount.entries()].sort((a, b) => Number(b[1].high) - Number(a[1].high) || b[1].n - a[1].n || a[1].first - b[1].first);
      const smash = average(simShots, "smash");
      const clubSpeed = average(simShots, "clubSpeed");
      out.sim = {
        sessions: clubSims.length,
        shots: simShots.length,
        clubSpeed,
        ballSpeed: average(simShots, "ballSpeed"),
        smash,
        carry: average(simShots, "carry"),
        carrySpread: carrySpreadOf(simShots),
        total: average(simShots, "total"),
        ballFlight: analyses.find((a) => a.ballFlight)?.ballFlight,
        issues: issues.slice(0, 3).map(([t]) => t),
      };
      for (const [title, e] of issues.slice(0, 2)) {
        out.coach.push({
          title,
          ruleId: e.d.id,
          source: "模擬器",
          severity: e.d.severity,
          evidence: e.d.evidence.slice(0, 3),
          drill: e.d.advice.slice(0, 2),
          target: simTarget(e.d.id, { smash, club, clubSpeed }),
          count: e.n,
        });
      }
      // 模擬器實測的問題優先當今天的重點（高嚴重度、球數多的那支桿）
      const top = issues[0];
      if (top) {
        const weight = (top[1].high ? 1000 : 500) + simShots.length;
        if (weight > focusWeight) {
          focusWeight = weight;
          focus = { club, title: top[0], how: top[1].d.advice[0] };
        }
      }
    }

    const clubVideos = shots.filter((s) => s.setup.club === club);
    if (clubVideos.length) {
      const headlineCount = new Map<string, { n: number; fb: CoachFeedback }>();
      const estimates: { lo: number; hi: number }[] = [];
      for (const s of clubVideos) {
        if (!s.metrics) continue;
        const fb = s.coach ?? ruleCoach(s.setup, withEffectiveTempo(s.metrics, effectiveTempo(s, allShots)), s.simLink);
        const e = headlineCount.get(fb.headline) ?? { n: 0, fb };
        e.n++;
        headlineCount.set(fb.headline, e);
        const carry = estimateSpeed(s, allShots, allSims, profileDriverCarry)?.carry;
        if (carry) estimates.push(carry);
      }
      const headlines = [...headlineCount.entries()].sort((a, b) => b[1].n - a[1].n);
      out.video = {
        count: clubVideos.length,
        tempo: tempoOf(clubVideos, allShots),
        estimatedCarry: estimates.length
          ? {
              lo: estimates.reduce((a, r) => a + r.lo, 0) / estimates.length,
              hi: estimates.reduce((a, r) => a + r.hi, 0) / estimates.length,
              n: estimates.length,
            }
          : undefined,
        headlines: headlines.map(([text, v]) => ({ text, count: v.n })),
      };
      for (const [title, v] of headlines.filter(([t]) => isIssue(t))) {
        if (out.coach.length >= 3) break;
        if (out.coach.some((c) => c.title === title)) continue;
        out.coach.push({
          title,
          source: "影片",
          evidence: v.fb.evidence.slice(0, 3),
          drill: v.fb.drill ? [v.fb.drill] : [],
          target: v.fb.retest_metric || undefined,
          count: v.n,
        });
      }
      const top = headlines.find(([t]) => isIssue(t));
      if (top) {
        const weight = 100 * top[1].n + clubVideos.length;
        if (weight > focusWeight) {
          focusWeight = weight;
          focus = { club, title: top[0], how: top[1].fb.drill };
        }
      }
    }
    out.equipment = out.equipment.slice(0, 3);
    return out;
  });

  const report: DailyReport = {
    day,
    videoCount: shots.length,
    simSessions: sims.length,
    simShots: simShotsOf(sims).length,
    clubs: clubDays,
    focus,
    summary: [],
    menu: [],
  };
  report.summary = summaryLines(report);
  report.menu = practiceMenu(report);
  return report;
}

// MARK: 比較、總評、菜單

export interface CompareItem {
  label: string;
  text: string;
  /** true 變好、false 變差、undefined 差不多 */
  better?: boolean;
}

/** 跟這支桿上一次練習比 */
export function compareItems(c: ClubDay): CompareItem[] {
  const p = c.previous;
  if (!p) return [];
  const out: CompareItem[] = [];
  const signed = (v: number, digits: number) => {
    const shown = Math.abs(v).toFixed(digits);
    if (Number(shown) === 0) return "持平";
    return `${v > 0 ? "+" : "−"}${shown}`;
  };
  if (c.sim?.carry !== undefined && p.carry !== undefined) {
    const d = c.sim.carry - p.carry;
    out.push({ label: "Carry", text: signed(d, 0) === "持平" ? "持平" : `${signed(d, 0)} 碼`, better: Math.abs(d) < 2 ? undefined : d > 0 });
  }
  if (c.sim?.smash !== undefined && p.smash !== undefined) {
    const d = c.sim.smash - p.smash;
    out.push({ label: "擊球效率", text: signed(d, 2), better: Math.abs(d) < 0.01 ? undefined : d > 0 });
  }
  if (c.sim?.carrySpread !== undefined && p.carrySpread !== undefined) {
    const d = c.sim.carrySpread - p.carrySpread;
    out.push({ label: "落點差距", text: signed(d, 0) === "持平" ? "持平" : `${signed(d, 0)} 碼`, better: Math.abs(d) < 3 ? undefined : d < 0 });
  }
  const ratio = c.video?.tempo?.ratio;
  if (ratio !== undefined && p.ratio !== undefined) {
    const closer = Math.abs(ratio - 3) - Math.abs(p.ratio - 3);
    out.push({ label: "節奏比", text: `${p.ratio.toFixed(1)} → ${ratio.toFixed(1)}`, better: Math.abs(closer) < 0.15 ? undefined : closer < 0 });
  }
  return out;
}

/** 「12/10」 */
export function shortDay(day: string): string {
  const [, m, d] = day.split("-").map(Number);
  return `${m}/${d}`;
}

/** 今日總評：練了什麼、做得好的、最該處理的 */
export function summaryLines(r: DailyReport): string[] {
  const lines: string[] = [];
  const parts = [r.simShots && `模擬器 ${r.simShots} 球`, r.videoCount && `揮桿影片 ${r.videoCount} 支`].filter(Boolean);
  lines.push(`今天練了 ${r.clubs.length} 支桿（${r.clubs.map((c) => c.name).join("、")}），${parts.join("、")}。`);

  const good: string[] = [];
  for (const c of r.clubs) {
    for (const it of compareItems(c)) {
      if (it.better) good.push(`${c.name} ${it.label}比上次 ${it.text}`);
    }
    const t = c.video?.tempo;
    if (t && t.ratio >= 2.7 && t.ratio <= 3.3 && !good.some((g) => g.startsWith(`${c.name} 節奏`))) good.push(`${c.name} 節奏 ${t.ratio.toFixed(1)} : 1 很穩`);
    if (c.sim && c.coach.every((x) => x.source !== "模擬器")) good.push(`${c.name} 模擬器數據都在正常範圍`);
  }
  if (good.length) lines.push(`做得好：${good.slice(0, 3).join("；")}。`);

  if (r.focus) {
    const club = clubDisplayName(r.focus.club);
    const repeated = r.clubs.find((c) => c.club === r.focus!.club)?.coach.find((x) => x.title === r.focus!.title);
    lines.push(`最需要處理：${club}的「${r.focus.title}」${repeated && repeated.count > 1 ? `（今天出現 ${repeated.count} 次）` : ""}，下次練習先從這裡開始。`);
  } else {
    lines.push("今天沒有明顯的問題，下次可以維持同樣的準備流程，多記錄幾球確認穩定度。");
  }
  return lines;
}

/** 下次練習菜單：暖身 → 先改今天的重點 → 其他桿 → 用同一支桿測試 */
export function practiceMenu(r: DailyReport): MenuStep[] {
  const steps: MenuStep[] = [{ title: "暖身", detail: "挖起桿或短鐵，七成力量，先找回擊球感覺", balls: "10 球" }];
  const focusClub = r.clubs.find((c) => c.club === r.focus?.club);
  const focusItem = focusClub?.coach.find((x) => x.title === r.focus?.title) ?? focusClub?.coach[0];
  if (focusClub && focusItem) {
    steps.push({ title: `${focusClub.name}：${focusItem.title}`, detail: focusItem.drill.join("；") || "放慢速度，專心改這一點", balls: "20 球" });
  }
  for (const c of r.clubs) {
    if (steps.length >= 4) break;
    if (c === focusClub) continue;
    const item = c.coach.find((x) => x.severity !== "low") ?? c.coach[0];
    if (item && item.drill.length) steps.push({ title: `${c.name}：${item.title}`, detail: item.drill[0], balls: "10–15 球" });
  }
  if (focusClub && focusItem) {
    steps.push({ title: `測試：${focusClub.name}`, detail: `正常揮桿，看${focusItem.target ? `「${focusItem.target}」` : "數字有沒有比今天好"}`, balls: "10 球" });
  } else {
    steps.push({ title: "測試", detail: "每支桿正常揮 5 球，比較和今天的 Carry 與落點差距", balls: "每支 5 球" });
  }
  return steps;
}

export const EQUIPMENT_LABEL: Record<EquipmentNote["kind"], string> = { try: "可以試", avoid: "先不要", later: "之後再考慮" };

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
  out.push("", "【今日總評】", ...r.summary);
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
        s.smash !== undefined && `擊球效率 ${s.smash.toFixed(2)}`,
      ].filter(Boolean);
      if (nums.length) out.push(`・模擬器 ${s.shots} 球：${nums.join("、")}`);
      if (s.ballFlight) out.push(`・主要球路：${s.ballFlight}`);
    }
    if (c.video) {
      const v = c.video;
      if (v.tempo) {
        out.push(`・揮桿影片 ${v.count} 支：節奏 ${v.tempo.ratio.toFixed(1)} : 1（上桿 ${v.tempo.backswing.toFixed(2)} 秒／下桿 ${v.tempo.downswing.toFixed(2)} 秒，${tempoSource(v.tempo)}）`);
      } else {
        out.push(`・揮桿影片 ${v.count} 支（尚未分析）`);
      }
    }
    const cmp = compareItems(c);
    if (cmp.length && c.previous) out.push(`・比上次（${shortDay(c.previous.day)}）：${cmp.map((x) => `${x.label} ${x.text}`).join("、")}`);
    for (const it of c.coach) {
      out.push(`▸ ${it.title}（${it.source}${it.count > 1 ? `，${it.count} 次` : ""}）`);
      if (it.evidence.length) out.push(`  依據：${it.evidence.join("；")}`);
      if (it.drill.length) out.push(`  練習：${it.drill.join("；")}`);
      if (it.target) out.push(`  下次檢查：${it.target}`);
    }
    for (const e of c.equipment) out.push(`・器材（${EQUIPMENT_LABEL[e.kind]}）：${e.text}`);
  }
  if (r.menu.length) {
    out.push("", "【下次練習菜單】");
    r.menu.forEach((m, i) => out.push(`${i + 1}. ${m.title}${m.balls ? `（${m.balls}）` : ""}：${m.detail}`));
  }
  out.push("", "—— 高球教練 App");
  return out.join("\n");
}
