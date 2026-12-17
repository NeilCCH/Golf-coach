import type { Handedness } from "../types";
import { idealRange } from "./ranges";
import {
  activeShots, average, formatValue, isDriver, spread, validTempo, withDerived,
  type Equipment, type SimSession, type SimShot,
} from "./types";

export type Severity = "high" | "medium" | "low";

export interface Diagnosis {
  id: string;
  title: string;
  severity: Severity;
  evidence: string[];
  /** 建議先做的動作或測試 */
  advice: string[];
}

export interface EquipmentNote {
  kind: "avoid" | "try" | "later";
  text: string;
}

/** 逐球球路的統計：只算同一球同時有出球方向和旋轉軸的球 */
export interface FlightSummary {
  /** 這次符合條件（未排除）的球數 */
  total: number;
  /** 可判斷球路的球數（分母） */
  classified: number;
  /** 各球路的球數，多的在前 */
  counts: { name: string; n: number }[];
  /** 畫面、報告、AI 共用的一句說明 */
  note: string;
}

export interface SimAnalysis {
  shots: SimShot[];
  averages: Partial<Record<string, number>>;
  diagnoses: Diagnosis[];
  equipment: EquipmentNote[];
  /** 最多的球路；兩種一樣多時並列；沒有可判斷的球時為空 */
  ballFlight?: string;
  flight: FlightSummary;
}

const fmtNum = (n: number, digits = 1) => n.toFixed(digits);

/**
 * 把「左右」換成以慣用手為準的「拉／推」方向：
 * 右手打者出球偏左＝拉（pull），後旋軸偏右＝右曲（fade/slice）。左手打者相反。
 */
function sides(handedness: Handedness) {
  const pullSign = handedness === "right" ? -1 : 1;
  return {
    /** 正值＝往拉球那一側 */
    pull: (v: number) => v * pullSign,
    /** 正值＝往 fade 那一側（右手打者是右曲） */
    fade: (v: number) => v * -pullSign,
  };
}

/** 依出球方向與旋轉軸給出常見的球路名稱 */
export function classifyBallFlight(launchH: number | undefined, spinAxis: number | undefined, handedness: Handedness): string | undefined {
  if (launchH === undefined || spinAxis === undefined) return undefined;
  const { pull, fade } = sides(handedness);
  const start = pull(launchH) > 2 ? "Pull" : pull(launchH) < -2 ? "Push" : "Straight";
  const curve = fade(spinAxis) > 10 ? "Slice" : fade(spinAxis) > 2 ? "Fade" : fade(spinAxis) < -10 ? "Hook" : fade(spinAxis) < -2 ? "Draw" : "";
  if (start === "Straight") return curve || "Straight";
  return curve ? `${start} ${curve}` : start;
}

/**
 * 依這支桿「能怎麼調」，把通用的調整方向轉成做得到的具體做法。
 * adjustable 沒填（未知）時用通用說法。
 */
export type DirectionPattern = "out-to-in" | "open-face" | "in-to-out" | "closed-face";

/** 單一球的路徑／桿面型態；出球方向和旋轉軸必須來自同一球 */
export function directionPattern(launchH: number | undefined, spinAxis: number | undefined, handedness: Handedness): DirectionPattern | undefined {
  if (launchH === undefined || spinAxis === undefined) return undefined;
  const { pull, fade } = sides(handedness);
  const p = pull(launchH);
  const f = fade(spinAxis);
  if (p > 2 && f > 2) return "out-to-in";
  if (p < -2 && f > 2) return "open-face";
  if (p < -2 && f < -2) return "in-to-out";
  if (p > 2 && f < -2) return "closed-face";
  return undefined;
}

const hasDirection = (s: SimShot) => s.launchH !== undefined && s.spinAxis !== undefined;

/** 逐球分類後彙總，不用兩個欄位各自的平均來猜球路 */
export function summarizeFlights(shots: SimShot[], handedness: Handedness): FlightSummary {
  const both = shots.filter(hasDirection);
  const map = new Map<string, number>();
  for (const s of both) {
    const name = classifyBallFlight(s.launchH, s.spinAxis, handedness)!;
    map.set(name, (map.get(name) ?? 0) + 1);
  }
  const counts = [...map.entries()].map(([name, n]) => ({ name, n })).sort((a, b) => b.n - a.n);
  const missing = shots.length - both.length;
  let note: string;
  if (shots.length === 0) note = "沒有可用的球";
  else if (both.length === 0) note = `球路資料不足：同一球要同時有出球方向和旋轉軸才能判斷（可判斷 0 球／共 ${shots.length} 球）`;
  else {
    note = `可判斷 ${both.length} 球（共 ${shots.length} 球）：${counts.map((c) => `${c.name} ${c.n} 球`).join("、")}`;
    if (missing) note += `；${missing} 球缺出球方向或旋轉軸，沒有算進球路`;
  }
  return { total: shots.length, classified: both.length, counts, note };
}

/** 最多的球路；並列時兩個都列出 */
function mainFlight(f: FlightSummary): string | undefined {
  if (!f.counts.length) return undefined;
  const top = f.counts.filter((c) => c.n === f.counts[0].n);
  return top.length > 1 ? `${top.map((c) => c.name).join("／")} 並列` : top[0].name;
}

function adjustText(equipment: Equipment | undefined) {
  const adj = equipment?.adjustable;
  const known = adj !== undefined;
  const can = {
    back: !known || adj.weights.includes("back"),
    heel: known && adj.weights.includes("heel"),
    toe: known && adj.weights.includes("toe"),
    loft: !known || adj.sleeveLoft,
    lie: known && adj.sleeveLie,
  };
  return {
    known,
    can,
    /** 會讓桿面更關閉的調整（抗右曲／Draw 設定） */
    closingMoves(): string[] {
      if (!known) return ["Draw 配重", "關閉桿面", "調高傾角"];
      return [can.heel && "配重移往跟部", can.lie && "套筒調直立（Upright）", can.loft && "套筒加大桿面角度（會讓桿面看起來更關）"].filter(Boolean) as string[];
    },
    /** 會讓桿面更開的調整（抗左曲／Fade 設定） */
    openingMoves(): string[] {
      if (!known) return ["Fade 配重", "打開桿面"];
      return [can.toe && "配重移往趾部", can.lie && "套筒調平（Flat）"].filter(Boolean) as string[];
    },
  };
}

export function analyzeSession(session: SimSession, spec: Equipment | undefined = session.equipment): SimAnalysis {
  const shaftWeight = spec?.shaftWeight;
  const adjust = adjustText(spec);
  const shots = activeShots(session).map(withDerived);
  const avg = (k: Parameters<typeof average>[1]) => average(shots, k);
  const keys = ["clubSpeed", "ballSpeed", "smash", "aoa", "launchV", "launchH", "spinLoft", "spin", "spinAxis", "height", "carry", "total", "lateral", "clubPath", "faceAngle"] as const;
  const averages: Partial<Record<string, number>> = {};
  for (const k of keys) averages[k] = avg(k);

  const diagnoses: Diagnosis[] = [];
  const equipment: EquipmentNote[] = [];
  const driver = isDriver(session.club);
  const { pull, fade } = sides(session.handedness);
  const cs = averages.clubSpeed;
  const range = (k: Parameters<typeof idealRange>[0]) => idealRange(k, session.club, cs);
  const smash = averages.smash;
  const spin = averages.spin;
  const launchV = averages.launchV;
  const aoa = averages.aoa;
  const spinLoft = averages.spinLoft;
  const pullLabel = session.handedness === "right" ? "左" : "右";
  const fadeLabel = session.handedness === "right" ? "右" : "左";

  if (shots.length === 0) return { shots, averages, diagnoses, equipment, flight: summarizeFlights(shots, session.handedness) };

  // 1. 打點偏低：上打、夾角小，理論上後旋應該偏低，實際卻是低起飛＋高後旋＋低效率
  const smashMin = range("smash")?.min ?? 1.45;
  const spinRange = range("spin");
  const launchRange = range("launchV");
  let lowStrike = false;
  if (driver && smash !== undefined && spin !== undefined && launchV !== undefined && spinRange?.max && launchRange?.min) {
    if (smash < smashMin - 0.02 && spin > spinRange.max + 300 && launchV < launchRange.min) {
      lowStrike = true;
      const evidence = [
        `擊球效率 ${fmtNum(smash, 2)}（理想 ${range("smash")?.text}）`,
        `起飛角 ${fmtNum(launchV)}°，低於理想 ${launchRange.text}`,
        `後旋 ${Math.round(spin)} rpm，高於理想 ${spinRange.text}`,
      ];
      if (aoa !== undefined && aoa >= 0) evidence.push(`入射角 ${fmtNum(aoa)}° 是上打，正常應該讓後旋變少，數據卻相反`);
      if (spinLoft !== undefined && spinLoft < 14) evidence.push(`後旋夾角只有 ${fmtNum(spinLoft)}°，卻打出高後旋，符合打在桿面下緣的齒輪效應`);
      diagnoses.push({
        id: "low-strike",
        title: "打點偏低，打在桿面下半部（垂直齒輪效應）",
        severity: "high",
        evidence,
        advice: [
          "Tee 插高約半顆球，讓球的上半部有一半露出桿頭頂緣",
          "桿面貼打點貼紙（或噴腳粉）確認實際打點是否偏低、偏跟部",
        ],
      });
    }
  }

  // 2. 打點偏高：起飛角過高、後旋過低
  if (driver && launchV !== undefined && spin !== undefined && launchRange?.max && spinRange?.min) {
    if (launchV > launchRange.max + 2 && spin < spinRange.min - 300) {
      diagnoses.push({
        id: "high-strike",
        title: "打點偏高，打在桿面上半部",
        severity: "medium",
        evidence: [`起飛角 ${fmtNum(launchV)}°（理想 ${launchRange.text}）`, `後旋 ${Math.round(spin)} rpm（理想 ${spinRange.text}）`],
        advice: ["Tee 降低一點，確認打點貼紙的位置"],
      });
    }
  }

  // 3. 出球方向＋曲球：逐球判斷路徑與桿面，再看哪一種佔多數
  const flight = summarizeFlights(shots, session.handedness);
  const patterned = shots.filter(hasDirection).map((shot) => ({ shot, p: directionPattern(shot.launchH, shot.spinAxis, session.handedness) }));
  const patternCount = new Map<DirectionPattern, number>();
  for (const x of patterned) if (x.p) patternCount.set(x.p, (patternCount.get(x.p) ?? 0) + 1);
  // 多數：超過可判斷球數的一半，且至少 2 球（整場只有 1 球可判斷時照樣判斷，但標明僅供參考）
  const dominant = [...patternCount.entries()].find(([, n]) => n * 2 > flight.classified && (n >= 2 || flight.classified === 1));
  if (dominant) {
    const [pattern, n] = dominant;
    const group = patterned.filter((x) => x.p === pattern).map((x) => x.shot);
    const groupLaunchH = average(group, "launchH")!;
    const groupAxis = average(group, "spinAxis")!;
    const startPull = pull(groupLaunchH);
    const curveFade = fade(groupAxis);
    const single = flight.classified === 1;
    const evidenceDir = [
      single ? "只有 1 球可判斷球路，僅供參考，多打幾球再確認" : `可判斷球路的 ${flight.classified} 球中有 ${n} 球是這個球路`,
      `這些球的出球方向平均 ${formatValue("launchH", groupLaunchH)}（理想左右 2° 內）`,
      `旋轉軸平均 ${formatValue("spinAxis", groupAxis)}（理想左右 3° 內）`,
    ];
    const groupPath = average(group, "clubPath");
    if (groupPath !== undefined) evidenceDir.push(`桿頭路徑 ${formatValue("clubPath", groupPath)}`);
    const cap = (sev: Severity): Severity => (single && sev === "high" ? "medium" : sev);
    if (pattern === "out-to-in") {
      diagnoses.push({
        id: "out-to-in",
        title: `揮桿路徑由外向內（Pull ${curveFade > 10 ? "Slice" : "Fade"}：起球偏${pullLabel}、往${fadeLabel}曲）`,
        severity: cap(startPull > 4 || curveFade > 5 ? "high" : "medium"),
        evidence: evidenceDir,
        advice: [
          `站姿微關（後腳往後退半步），讓肩膀和腳尖線對齊目標${fadeLabel}側`,
          `練習由內側往「${session.handedness === "right" ? "一點鐘" : "十一點鐘"}方向」送桿，先把出球方向收斂到左右 2° 內`,
        ],
      });
      const closing = adjust.closingMoves();
      if (closing.length) {
        equipment.push({
          kind: "avoid",
          text: `暫時不要調成抗${fadeLabel}曲（${closing.join("／")}）：起球已經偏${pullLabel}，關閉桿面會讓球起得更${pullLabel}，變成大${pullLabel}拉（Dead Pull）`,
        });
      }
    } else if (pattern === "open-face") {
      diagnoses.push({
        id: "open-face",
        title: `桿面開放（Push ${curveFade > 10 ? "Slice" : "Fade"}：起球偏${fadeLabel}、繼續往${fadeLabel}曲）`,
        severity: cap("high"),
        evidence: evidenceDir,
        advice: ["檢查握桿（可稍微加強握）與擊球時桿面是否打開", "練習時刻意讓前臂在擊球區旋轉關閉桿面"],
      });
      const closing = adjust.closingMoves();
      if (!adjust.known) {
        equipment.push({ kind: "try", text: `可考慮把配重往跟部或調成抗${fadeLabel}設定（Draw），幫助桿面閉合` });
      } else if (closing.length) {
        equipment.push({ kind: "try", text: `這支桿可以：${closing.join("、")}，幫助桿面閉合、減少往${fadeLabel}曲` });
      } else {
        equipment.push({ kind: "later", text: `這支桿沒有抗${fadeLabel}的調整，若握桿和桿面修正後仍偏${fadeLabel}，可考慮試打 Draw 版本的桿頭` });
      }
    } else if (pattern === "in-to-out") {
      diagnoses.push({
        id: "in-to-out",
        title: `揮桿路徑由內向外（Push ${curveFade < -10 ? "Hook" : "Draw"}）`,
        severity: cap(startPull < -4 ? "medium" : "low"),
        evidence: evidenceDir,
        advice: ["下桿讓身體持續轉動，避免手臂往外推送", "站姿與肩線對齊目標，避免過度關閉"],
      });
    } else {
      diagnoses.push({
        id: "closed-face",
        title: `桿面關閉（Pull ${curveFade < -10 ? "Hook" : "Draw"}）`,
        severity: cap("high"),
        evidence: evidenceDir,
        advice: ["檢查握桿是否過強，擊球時避免手腕過早翻轉"],
      });
      equipment.push({ kind: "avoid", text: `不要再加抗${fadeLabel}（Draw）設定，可考慮把配重移回中性或後方` });
      const opening = adjust.openingMoves();
      if (adjust.known && opening.length) equipment.push({ kind: "try", text: `這支桿可以：${opening.join("、")}，減少桿面過度關閉` });
    }
  }
  // 左右兩邊的球都有、沒有一種佔多數：先處理一致性，不給路徑建議
  let mixedFlight: string | undefined;
  if (!dominant && flight.classified >= 2) {
    const dir = patterned.map((x) => ({ p: pull(x.shot.launchH!), f: fade(x.shot.spinAxis!) }));
    const bothCurves = dir.some((d) => d.f > 2) && dir.some((d) => d.f < -2);
    const bothStarts = dir.some((d) => d.p > 2) && dir.some((d) => d.p < -2);
    if (bothCurves || bothStarts) {
      mixedFlight = `球路左右兩邊都有（${flight.counts.map((c) => `${c.name} ${c.n} 球`).join("、")}），沒有一種佔多數，先不判斷路徑或桿面`;
    }
  }

  // 4. 擊球效率偏低但不是上下打點的典型樣子：可能是跟部／趾部
  if (smash !== undefined && smash < smashMin - 0.02 && !lowStrike) {
    diagnoses.push({
      id: "low-smash",
      title: "擊球效率偏低，打點偏離甜蜜點",
      severity: "medium",
      evidence: [`擊球效率 ${fmtNum(smash, 2)}（理想 ${range("smash")?.text}）`],
      advice: ["用打點貼紙確認是偏跟部、趾部，還是偏上下", "先用七、八成力量打 10 球，把打點集中再加速"],
    });
  }

  // 5. 一號木下打
  if (driver && aoa !== undefined && aoa < 0) {
    diagnoses.push({
      id: "negative-aoa",
      title: "一號木向下擊球（入射角為負）",
      severity: "medium",
      evidence: [`入射角平均 ${fmtNum(aoa)}°（理想 +2° ～ +5°）`],
      advice: ["球位放在前腳跟內側，Tee 架高", "準備時上半身微微往後傾，讓桿頭在最低點之後才擊球"],
    });
  }

  // 6. 一致性
  const launchHSpread = spread(shots, "launchH");
  const carrySpread = spread(shots, "carry");
  if (mixedFlight || (launchHSpread !== undefined && launchHSpread > 4) || (carrySpread !== undefined && carrySpread > 15)) {
    const evidence: string[] = [];
    if (mixedFlight) evidence.push(mixedFlight);
    if (launchHSpread !== undefined) evidence.push(`出球方向的差距 ${fmtNum(launchHSpread)}°`);
    if (carrySpread !== undefined) evidence.push(`飛行距離的差距 ${fmtNum(carrySpread)} 碼`);
    const advice = ["固定準備流程與球位，每次調整只改一件事，再打 5 球比較"];
    if (mixedFlight) advice.unshift("先固定站位、球位和瞄準，打 5 球看出球方向能不能收斂到同一側，再來判斷路徑或桿面");
    diagnoses.push({
      id: "consistency",
      title: mixedFlight ? "球路左右不一，擊球一致性不足" : "每球差異大，擊球一致性不足",
      severity: mixedFlight ? "medium" : "low",
      evidence,
      advice,
    });
  }

  // 7. 節奏
  const tempo = validTempo(session);
  if (tempo) {
    const ratio = tempo.backswing / tempo.downswing;
    if (ratio < 2.5 || ratio > 3.5) {
      diagnoses.push({
        id: "tempo",
        title: ratio < 2.5 ? "上桿偏快，節奏比偏低" : "上桿偏慢，節奏比偏高",
        severity: "low",
        evidence: [`上桿 ${fmtNum(tempo.backswing, 2)} 秒／下桿 ${fmtNum(tempo.downswing, 2)} 秒，比例 ${fmtNum(ratio)} : 1（常見約 3 : 1）`],
        advice: ["用口令「一、二、三－打」練習，讓上桿時間約為下桿的 3 倍"],
      });
    }
  }

  // 球具：低彈道先調打點，不急著換配置；輕桿身＋左右不穩可考慮加重
  if (lowStrike) {
    if (adjust.can.back) {
      equipment.push({ kind: "try", text: "重配重先放在後方（Back），深重心可提高容錯並幫助拉高彈道" });
    }
    if (adjust.can.loft) {
      const reason = "低彈道的主因是打點，不是角度";
      const existing = equipment.find((e) => e.kind === "avoid" && e.text.includes("桿面角度"));
      if (existing) existing.text += `；也不要用加大桿面角度來救彈道，${reason}`;
      else equipment.push({ kind: "avoid", text: `先不要調高桿面角度（Higher）來救彈道：${reason}` });
    }
  }
  if (shaftWeight !== undefined && shaftWeight <= 45 && smash !== undefined) {
    // 用每球偏離的絕對值平均，左右兩邊的球不會互相抵銷
    const offline = shots.map((x) => x.launchH).filter((v): v is number => v !== undefined).map(Math.abs);
    const meanOffline = offline.length ? offline.reduce((a, v) => a + v, 0) / offline.length : 0;
    const unstable = (launchHSpread ?? 0) > 5 || meanOffline > 5;
    if (smash < 1.45 || unstable) {
      equipment.push({
        kind: "later",
        text: `調整 Tee 高與打點後，若出球方向仍常偏超過 5° 或擊球效率無法突破 1.45，可試打重約 10 克的桿身（${shaftWeight} 克 → ${shaftWeight + 10} 克級），幫助感受桿頭、穩定下桿`,
      });
    }
  }

  const order: Record<Severity, number> = { high: 0, medium: 1, low: 2 };
  diagnoses.sort((a, b) => order[a.severity] - order[b.severity]);
  return {
    shots,
    averages,
    diagnoses,
    equipment,
    ballFlight: mainFlight(flight),
    flight,
  };
}
