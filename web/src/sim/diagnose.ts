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

export interface SimAnalysis {
  shots: SimShot[];
  averages: Partial<Record<string, number>>;
  diagnoses: Diagnosis[];
  equipment: EquipmentNote[];
  ballFlight?: string;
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
  const launchH = averages.launchH;
  const spinAxis = averages.spinAxis;
  const pullLabel = session.handedness === "right" ? "左" : "右";
  const fadeLabel = session.handedness === "right" ? "右" : "左";

  if (shots.length === 0) return { shots, averages, diagnoses, equipment };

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

  // 3. 出球方向＋曲球：判斷路徑與桿面
  if (launchH !== undefined && spinAxis !== undefined) {
    const startPull = pull(launchH);
    const curveFade = fade(spinAxis);
    const evidenceDir = [
      `出球方向平均 ${formatValue("launchH", launchH)}（理想左右 2° 內）`,
      `旋轉軸平均 ${formatValue("spinAxis", spinAxis)}（理想左右 3° 內）`,
    ];
    if (averages.clubPath !== undefined) evidenceDir.push(`桿頭路徑 ${formatValue("clubPath", averages.clubPath)}`);
    if (startPull > 2 && curveFade > 2) {
      diagnoses.push({
        id: "out-to-in",
        title: `揮桿路徑由外向內（Pull ${curveFade > 10 ? "Slice" : "Fade"}：起球偏${pullLabel}、往${fadeLabel}曲）`,
        severity: startPull > 4 || curveFade > 5 ? "high" : "medium",
        evidence: evidenceDir,
        advice: [
          "站姿微關（後腳往後退半步），讓肩膀和腳尖線對齊目標右側",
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
    } else if (startPull < -2 && curveFade > 2) {
      diagnoses.push({
        id: "open-face",
        title: `桿面開放（Push ${curveFade > 10 ? "Slice" : "Fade"}：起球偏${fadeLabel}、繼續往${fadeLabel}曲）`,
        severity: "high",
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
    } else if (startPull < -2 && curveFade < -2) {
      diagnoses.push({
        id: "in-to-out",
        title: `揮桿路徑由內向外（Push ${curveFade < -10 ? "Hook" : "Draw"}）`,
        severity: startPull < -4 ? "medium" : "low",
        evidence: evidenceDir,
        advice: ["下桿讓身體持續轉動，避免手臂往外推送", "站姿與肩線對齊目標，避免過度關閉"],
      });
    } else if (startPull > 2 && curveFade < -2) {
      diagnoses.push({
        id: "closed-face",
        title: `桿面關閉（Pull ${curveFade < -10 ? "Hook" : "Draw"}）`,
        severity: "high",
        evidence: evidenceDir,
        advice: ["檢查握桿是否過強，擊球時避免手腕過早翻轉"],
      });
      equipment.push({ kind: "avoid", text: `不要再加抗${fadeLabel}（Draw）設定，可考慮把配重移回中性或後方` });
      const opening = adjust.openingMoves();
      if (adjust.known && opening.length) equipment.push({ kind: "try", text: `這支桿可以：${opening.join("、")}，減少桿面過度關閉` });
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
  if ((launchHSpread !== undefined && launchHSpread > 4) || (carrySpread !== undefined && carrySpread > 15)) {
    const evidence: string[] = [];
    if (launchHSpread !== undefined) evidence.push(`出球方向的差距 ${fmtNum(launchHSpread)}°`);
    if (carrySpread !== undefined) evidence.push(`飛行距離的差距 ${fmtNum(carrySpread)} 碼`);
    diagnoses.push({
      id: "consistency",
      title: "每球差異大，擊球一致性不足",
      severity: "low",
      evidence,
      advice: ["固定準備流程與球位，每次調整只改一件事，再打 5 球比較"],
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
    const unstable = (launchHSpread ?? 0) > 5 || Math.abs(launchH ?? 0) > 5;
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
    ballFlight: classifyBallFlight(launchH, spinAxis, session.handedness),
  };
}
