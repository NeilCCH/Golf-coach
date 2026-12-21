/**
 * 下場記分：9 或 18 洞，全部存在手機，沒有網路也能用。
 * 每洞記桿數、推桿、開球落點與罰桿；上果嶺（GIR）由桿數和推桿自動算。
 */
export type Fairway = "hit" | "left" | "right";

export interface HoleScore {
  par: number;
  strokes?: number;
  putts?: number;
  /** 只有四桿洞、五桿洞記 */
  fairway?: Fairway;
  penalties?: number;
}

export interface Round {
  id: string;
  createdAt: number;
  course: string;
  holes: 9 | 18;
  /** 9 洞時從第幾洞開始（1 或 10） */
  startHole: 1 | 10;
  scores: HoleScore[];
  note: string;
  finishedAt?: number;
}

/** 一般 72 桿球場的預設標準桿 */
export const DEFAULT_PARS = [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 3, 5, 4, 4, 3, 4, 5, 4];

export const FAIRWAY_LABEL: Record<Fairway, string> = { left: "左", hit: "中", right: "右" };

/** 這場的洞號（9 洞從 10 開始時是 10～18） */
export function holeNumber(round: Pick<Round, "startHole">, index: number): number {
  return round.startHole + index;
}

/** 同一個球場最近一次的各洞標準桿，用來帶入新的一場 */
export function lastPars(rounds: Round[], course: string, holes: 9 | 18, startHole: 1 | 10): number[] | undefined {
  const name = course.trim();
  if (!name) return undefined;
  const sorted = [...rounds].sort((a, b) => b.createdAt - a.createdAt);
  for (const r of sorted) {
    if (r.course.trim() !== name) continue;
    // 18 洞的紀錄可以給 9 洞用，反之只能補到有的那一半
    const full: (number | undefined)[] = new Array(18).fill(undefined);
    r.scores.forEach((s, i) => (full[r.startHole - 1 + i] = s.par));
    const want = full.slice(startHole - 1, startHole - 1 + holes);
    if (want.every((p) => p !== undefined)) return want as number[];
  }
  return undefined;
}

export function newRound(course: string, holes: 9 | 18, startHole: 1 | 10, rounds: Round[], now = Date.now()): Round {
  const start = holes === 18 ? 1 : startHole;
  const pars = lastPars(rounds, course, holes, start) ?? DEFAULT_PARS.slice(start - 1, start - 1 + holes);
  return {
    id: crypto.randomUUID(),
    createdAt: now,
    course: course.trim(),
    holes,
    startHole: start,
    scores: pars.map((par) => ({ par })),
    note: "",
  };
}

/** 過去去過的球場（新的在前） */
export function knownCourses(rounds: Round[]): string[] {
  const out: string[] = [];
  for (const r of [...rounds].sort((a, b) => b.createdAt - a.createdAt)) {
    const name = r.course.trim();
    if (name && !out.includes(name)) out.push(name);
  }
  return out;
}

/** 上果嶺：用的桿數 ≤ 標準桿 − 2 */
export function isGir(h: HoleScore): boolean | undefined {
  if (h.strokes === undefined || h.putts === undefined) return undefined;
  return h.strokes - h.putts <= h.par - 2;
}

/** 這洞成績的名稱 */
export function scoreName(h: HoleScore): string | undefined {
  if (h.strokes === undefined) return undefined;
  const d = h.strokes - h.par;
  if (h.strokes === 1) return "一桿進洞";
  if (d <= -2) return "老鷹";
  if (d === -1) return "小鳥";
  if (d === 0) return "標準桿";
  if (d === 1) return "柏忌";
  if (d === 2) return "雙柏忌";
  return `+${d}`;
}

export interface RoundStats {
  played: number;
  strokes: number;
  par: number;
  /** 已打洞數的桿數 − 標準桿 */
  toPar: number;
  front?: number;
  back?: number;
  putts?: number;
  puttHoles: number;
  threePutts: number;
  onePutts: number;
  fairways: { hit: number; left: number; right: number; total: number };
  gir: { hit: number; total: number };
  penalties: number;
  dist: { eagle: number; birdie: number; par: number; bogey: number; double: number; worse: number };
  /** 三、四、五桿洞的平均桿數 */
  parAvg: Partial<Record<3 | 4 | 5, number>>;
}

const sum = (v: number[]) => v.reduce((a, x) => a + x, 0);

export function roundStats(round: Round): RoundStats {
  const played = round.scores.filter((h) => h.strokes !== undefined);
  const strokes = sum(played.map((h) => h.strokes!));
  const par = sum(played.map((h) => h.par));
  const withPutts = played.filter((h) => h.putts !== undefined);
  const nineSum = (from: number) => {
    const part = round.scores.slice(from, from + 9);
    return part.length === 9 && part.every((h) => h.strokes !== undefined) ? sum(part.map((h) => h.strokes!)) : undefined;
  };
  const fw = { hit: 0, left: 0, right: 0, total: 0 };
  for (const h of played) {
    if (h.par < 4 || !h.fairway) continue;
    fw.total += 1;
    fw[h.fairway] += 1;
  }
  const gir = { hit: 0, total: 0 };
  for (const h of played) {
    const g = isGir(h);
    if (g === undefined) continue;
    gir.total += 1;
    if (g) gir.hit += 1;
  }
  const dist = { eagle: 0, birdie: 0, par: 0, bogey: 0, double: 0, worse: 0 };
  for (const h of played) {
    const d = h.strokes! - h.par;
    if (d <= -2) dist.eagle += 1;
    else if (d === -1) dist.birdie += 1;
    else if (d === 0) dist.par += 1;
    else if (d === 1) dist.bogey += 1;
    else if (d === 2) dist.double += 1;
    else dist.worse += 1;
  }
  const parAvg: RoundStats["parAvg"] = {};
  for (const p of [3, 4, 5] as const) {
    const list = played.filter((h) => h.par === p);
    if (list.length) parAvg[p] = sum(list.map((h) => h.strokes!)) / list.length;
  }
  return {
    played: played.length,
    strokes,
    par,
    toPar: strokes - par,
    front: round.holes === 18 ? nineSum(0) : undefined,
    back: round.holes === 18 ? nineSum(9) : undefined,
    putts: withPutts.length ? sum(withPutts.map((h) => h.putts!)) : undefined,
    puttHoles: withPutts.length,
    threePutts: withPutts.filter((h) => h.putts! >= 3).length,
    onePutts: withPutts.filter((h) => h.putts! === 1).length,
    fairways: fw,
    gir,
    penalties: sum(played.map((h) => h.penalties ?? 0)),
    dist,
    parAvg,
  };
}

export function toParText(n: number): string {
  return n === 0 ? "E" : n > 0 ? `+${n}` : `${n}`;
}

const pct = (a: number, b: number) => `${Math.round((a / b) * 100)}%`;

/** 一行一行的數據摘要 */
export function statLines(s: RoundStats): string[] {
  const out: string[] = [];
  if (s.putts !== undefined) {
    out.push(`推桿 ${s.putts}（每洞 ${(s.putts / s.puttHoles).toFixed(1)}）・三推 ${s.threePutts} 洞・一推 ${s.onePutts} 洞`);
  }
  if (s.fairways.total) out.push(`球道命中 ${s.fairways.hit}/${s.fairways.total}（${pct(s.fairways.hit, s.fairways.total)}）・偏左 ${s.fairways.left}・偏右 ${s.fairways.right}`);
  if (s.gir.total) out.push(`上果嶺 ${s.gir.hit}/${s.gir.total}（${pct(s.gir.hit, s.gir.total)}）`);
  if (s.penalties) out.push(`罰桿 ${s.penalties}`);
  const avg = ([3, 4, 5] as const).filter((p) => s.parAvg[p] !== undefined).map((p) => `${p} 桿洞 ${s.parAvg[p]!.toFixed(1)}`);
  if (avg.length) out.push(`平均：${avg.join("・")}`);
  return out;
}

export interface RoundInsight {
  title: string;
  detail: string;
  /** 建議練習 */
  drill: string;
}

/** 依這場的數據給幾條練習建議（最多三條，重要的在前） */
export function roundInsights(s: RoundStats): RoundInsight[] {
  const out: { weight: number; item: RoundInsight }[] = [];
  if (s.played < 3) return [];
  if (s.puttHoles >= 3) {
    const perHole = s.putts! / s.puttHoles;
    if (s.threePutts >= 2 || perHole > 2) {
      out.push({
        weight: s.threePutts * 2 + (perHole - 2) * 10,
        item: {
          title: "推桿掉桿",
          detail: `每洞 ${perHole.toFixed(1)} 推，三推 ${s.threePutts} 洞`,
          drill: "練長推距離感：從 10、15、20 步各推 5 球，目標停在洞口 1 步內",
        },
      });
    }
  }
  if (s.fairways.total >= 3) {
    const rate = s.fairways.hit / s.fairways.total;
    if (rate < 0.4) {
      const side = s.fairways.left > s.fairways.right * 1.5 ? "偏左居多" : s.fairways.right > s.fairways.left * 1.5 ? "偏右居多" : "左右都有";
      out.push({
        weight: (0.4 - rate) * 20 + 2,
        item: {
          title: "開球上球道太少",
          detail: `命中 ${s.fairways.hit}/${s.fairways.total}，${side}`,
          drill: "練習場用一號木或三號木打 10 球，設定兩根旗桿當球道，計算落在中間的球數",
        },
      });
    }
  }
  if (s.gir.total >= 3 && s.gir.hit / s.gir.total < 0.2) {
    out.push({
      weight: 3,
      item: {
        title: "很少標準桿上果嶺",
        detail: `上果嶺 ${s.gir.hit}/${s.gir.total}`,
        drill: "練 100 碼內：挖起桿、九號鐵各打 10 球，記下打到 10 碼範圍內的球數",
      },
    });
  }
  const big = s.dist.double + s.dist.worse;
  if (big >= 3) {
    out.push({
      weight: big + s.dist.worse,
      item: {
        title: "雙柏忌以上太多",
        detail: `${big} 洞雙柏忌以上`,
        drill: "遇到麻煩先安全救出回球道，不要硬打；練習場多練切桿與沙坑救球",
      },
    });
  }
  if (s.penalties >= 2) {
    out.push({
      weight: s.penalties * 1.5,
      item: {
        title: "罰桿偏多",
        detail: `共 ${s.penalties} 桿罰桿`,
        drill: "有 OB 或水障礙的洞改用好控制的球桿開球，先求安全",
      },
    });
  }
  return out.sort((a, b) => b.weight - a.weight).slice(0, 3).map((x) => x.item);
}

/** 純文字記分卡（分享到 Line） */
export function roundText(round: Round, dayLabel: string): string {
  const s = roundStats(round);
  const lines = [`⛳ ${round.course || "未命名球場"}・${dayLabel}`, `${round.holes} 洞 ${s.strokes} 桿（${toParText(s.toPar)}）${s.played < round.holes ? `・已打 ${s.played} 洞` : ""}`];
  if (s.front !== undefined && s.back !== undefined) lines.push(`前九 ${s.front}・後九 ${s.back}`);
  lines.push(...statLines(s));
  const holes = round.scores
    .map((h, i) => (h.strokes === undefined ? undefined : `${holeNumber(round, i)}:${h.strokes}`))
    .filter(Boolean)
    .join(" ");
  if (holes) lines.push(`逐洞 ${holes}`);
  const tips = roundInsights(s);
  if (tips.length) lines.push("下次練習：" + tips.map((t) => t.title).join("、"));
  if (round.note.trim()) lines.push(`備註：${round.note.trim()}`);
  return lines.join("\n");
}
