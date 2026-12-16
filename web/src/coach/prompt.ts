import { cameraAngleLabel, handednessLabel, playbackSpeedLabel } from "../types";
import type { PlaybackSpeed, ShotSetup, SwingMetrics } from "../types";

export const SYSTEM_PROMPT = `你是一位資深高爾夫教練，協助業餘球友在練習場改善揮桿。你會收到同一次揮桿的關鍵畫格（準備、上桿頂點、擊球附近、收桿），以及手機在本機用姿勢偵測算出的數據。

判斷規則：
1. 只根據畫格中看得到的動作和提供的數據下判斷。單一機位的 2D 影片看不出桿面角、桿頭路徑、擊球點和球路，不要推測這些數值；需要時列在 data_gaps。
2. 只挑一個最值得先處理的現象，寫在 headline。evidence 列出依據，每一條都要指出是哪個畫格看到的，或是哪項數據。
3. drill 給一個下一組球就能做的練習，寫清楚球數、動作提示和要注意的感覺。
4. retest_metric 給一個能用同樣機位再拍一次、由本 App 數據或畫格驗證的指標。
5. 姿勢偵測數據可能有誤差。數據和畫面看到的不一致時，以畫面為準，並調低 confidence。
6. 人或球桿出框、畫面模糊、機位歪斜或遮擋太多，導致無法判斷時，needs_reshoot 設為 true，在 reshoot_reason 說明要怎麼重拍；不需要重拍時 reshoot_reason 給空字串。
7. 有球友背景時，練習要配合球友的目標並避開身體限制；畫面看到的現象和球友自述的失誤或過去數據吻合時可以點出關聯。
8. 使用繁體中文，語氣直接、具體、簡潔，不要客套話。`;

export const FINAL_REQUEST = "請依照判斷規則，給出這次揮桿的回饋。";

const sec = (v?: number) => (v === undefined ? "無法計算" : `${v.toFixed(2)} 秒`);
const deg = (v?: number) => (v === undefined ? "無法計算" : `${v.toFixed(0)}°`);
const shift = (v?: number) => (v === undefined ? "無法計算" : `${v >= 0 ? "+" : ""}${v.toFixed(2)}`);

export function buildContext(
  setup: ShotSetup,
  m: SwingMetrics,
  speed: PlaybackSpeed,
  frameCount: number,
  background: string[] = [],
  /** 這一球節奏的來源（寫在這一球的數據旁邊，不放進背景） */
  tempoNotes: string[] = [],
): string {
  const lines = [
    "【拍攝條件】",
    `球桿：${setup.club}；慣用手：${handednessLabel[setup.handedness]}；機位：${cameraAngleLabel[setup.cameraAngle]}；練習目標：${setup.goal}`,
    `影片速度：${playbackSpeedLabel[speed]}（秒數已換算成真實時間）`,
    "",
    "【姿勢偵測數據】",
    `這一球的上桿時間：${sec(m.backswingSeconds)}；下桿時間：${sec(m.downswingSeconds)}；節奏比：${m.tempoRatio === undefined ? "無法計算" : `${m.tempoRatio.toFixed(1)} : 1`}`,
    ...tempoNotes,
    `軀幹相對垂直線角度：準備 ${deg(m.torsoTiltAddress)}、上桿頂點 ${deg(m.torsoTiltTop)}、擊球 ${deg(m.torsoTiltImpact)}`,
    `準備到擊球的頭部位移（以軀幹長度為單位，x 正值為畫面右方、y 正值為向上）：x ${shift(m.headShiftX)}、y ${shift(m.headShiftY)}`,
    `準備到擊球的骨盆位移（同上單位）：x ${shift(m.hipShiftX)}、y ${shift(m.hipShiftY)}`,
    `有效偵測畫格比例：${Math.round(m.validFrameRatio * 100)}%（共分析 ${m.analyzedFrameCount} 格）`,
  ];
  if (m.issues.length) lines.push(`資料品質提醒：${m.issues.join("；")}`);
  if (background.length) lines.push("", "【球友背景（自述與過去累積的數據，供參考；不是這一球的數據）】", ...background);
  lines.push("");
  lines.push(frameCount > 0 ? `以下是 ${frameCount} 張關鍵畫格：` : "使用者選擇不傳送畫格，請只根據數據判斷，並調低 confidence。");
  return lines.join("\n");
}

export const FEEDBACK_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["headline", "evidence", "drill", "retest_metric", "confidence", "needs_reshoot", "reshoot_reason", "data_gaps"],
  properties: {
    headline: { type: "string", description: "最優先處理的一個現象，20 字以內" },
    evidence: { type: "array", items: { type: "string" }, description: "判斷依據，引用畫格或數據" },
    drill: { type: "string", description: "下一組球就能做的練習，含球數與動作提示" },
    retest_metric: { type: "string", description: "用同樣拍攝方式複測的指標" },
    confidence: { type: "string", enum: ["high", "medium", "low"] },
    needs_reshoot: { type: "boolean" },
    reshoot_reason: { type: "string", description: "需要重拍時說明怎麼拍；不需要時留空字串" },
    data_gaps: { type: "array", items: { type: "string" }, description: "這次資料無法判斷的項目" },
  },
} as const;
