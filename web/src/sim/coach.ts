import { MODEL, callClaude, parseJsonResponse } from "../coach/client";
import { handednessLabel } from "../types";
import type { SimAnalysis } from "./diagnose";
import { idealRange, rangeStatus, statusLabel } from "./ranges";
import { specLines } from "../profile/specLookup";
import { SIM_FIELDS, formatValue, validTempo, type Equipment, headName, shaftLine, type SimCoachFeedback, type SimSession, type SimShot } from "./types";

// ---- 拍模擬器螢幕，讀出數字 ----

const NUMBER_OR_NULL = { anyOf: [{ type: "number" }, { type: "null" }] };

const READ_SCHEMA = {
  type: "object",
  properties: {
    shots: {
      type: "array",
      items: {
        type: "object",
        properties: {
          ...Object.fromEntries(SIM_FIELDS.map((f) => [f.key, NUMBER_OR_NULL])),
          shotType: { anyOf: [{ type: "string" }, { type: "null" }] },
        },
        required: [...SIM_FIELDS.map((f) => f.key), "shotType"],
        additionalProperties: false,
      },
    },
    unit_notes: { type: "string" },
  },
  required: ["shots", "unit_notes"],
  additionalProperties: false,
};

const READ_PROMPT = `這是一張高爾夫模擬器或發射監測器的螢幕照片（或截圖）。請把畫面上每一球的數據讀出來。

規則：
1. 一張圖可能只有一球，也可能是多球的表格；每一球給一筆。
2. 只填畫面上真的看得到的數字，看不到或看不清楚的欄位填 null，不要推算。
3. 單位統一：速度 mph、距離碼（yards）、最高點英尺（ft）、角度度、轉速 rpm、飛行時間秒。畫面是公尺、km/h 或 m/s 時請換算，並在 unit_notes 說明。
4. 左右方向一律「右為正、左為負」：例如 Launch H「4.8° L」填 -4.8，Spin Axis「7.3° R」填 7.3，Lateral「22.2 L」填 -22.2。有些機器用 +/- 表示方向，請依該機器的說明判斷，無法確定時在 unit_notes 註明。
5. 欄位對照：Club Speed→clubSpeed、Ball Speed→ballSpeed、Smash Factor→smash、Attack Angle/AOA→aoa、Launch Angle/Launch V/VLA→launchV、Launch Direction/Launch H/HLA→launchH、Spin Loft→spinLoft、Spin Rate/Back Spin→spin、Spin Axis→spinAxis、Club Path→clubPath、Face Angle/Face to Target→faceAngle、Dynamic Loft→dynamicLoft、Height/Apex→height、Flight Time/Hang Time→flightTime、Carry→carry、Roll/Run→roll、Total→total、Lateral/Side/Offline→lateral、Shot Type→shotType。`;

/** 讀取模擬器螢幕照片，回傳每一球的數據與單位備註 */
export async function readSimulatorPhotos(apiKey: string, jpegBase64: string[]): Promise<{ shots: SimShot[]; notes: string }> {
  const content: unknown[] = [];
  jpegBase64.forEach((data, i) => {
    if (jpegBase64.length > 1) content.push({ type: "text", text: `第 ${i + 1} 張` });
    content.push({ type: "image", source: { type: "base64", media_type: "image/jpeg", data } });
  });
  content.push({ type: "text", text: READ_PROMPT });
  const data = await callClaude(apiKey, {
    model: MODEL,
    max_tokens: 8000,
    output_config: { effort: "low", format: { type: "json_schema", schema: READ_SCHEMA } },
    fallbacks: "default",
    messages: [{ role: "user", content }],
  });
  const parsed = parseJsonResponse<{ shots: Record<string, number | string | null>[]; unit_notes: string }>(
    data,
    "無法讀取這張照片，請改用手動輸入。",
  );
  const shots = parsed.shots.map((raw): SimShot => {
    const shot: SimShot = { id: crypto.randomUUID() };
    for (const f of SIM_FIELDS) {
      const v = raw[f.key];
      if (typeof v === "number" && Number.isFinite(v)) shot[f.key] = v;
    }
    if (typeof raw.shotType === "string" && raw.shotType.trim()) shot.shotType = raw.shotType.trim();
    return shot;
  });
  return { shots, notes: parsed.unit_notes };
}

/** 照片縮小成 JPEG base64（長邊最多 1600 像素，省流量也夠看清楚數字） */
export async function imageFileToJpegBase64(file: Blob, maxDimension = 1600): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const dataUrl = canvas.toDataURL("image/jpeg", 0.85);
  return dataUrl.slice(dataUrl.indexOf(",") + 1);
}

// ---- 模擬器數據的 AI 教練 ----

export const SIM_SYSTEM_PROMPT = `你是一位資深高爾夫教練兼球具調校師（club fitter），根據模擬器數據、揮桿節奏與球具配置，給業餘球友具體可執行的建議。

判斷規則：
1. 先看擊球品質（打點、擊球效率），再看方向（路徑、桿面），最後才談球具。打點和路徑還沒穩定前，不要把問題歸咎於球具。
2. 數據之間互相矛盾時要點出來並解釋物理原因（例如上打、後旋夾角小，後旋卻很高，代表打點偏低的齒輪效應）。
3. diagnoses 每一項的 evidence 都要引用實際數字。資料不足以判斷的寫進 data_gaps，不要猜。
4. actions 依優先順序排列，最多 4 項，每項寫清楚怎麼做（球數、動作提示）和用哪個模擬器數字驗證（retest）。
5. equipment 只給和數據一致的建議，並寫明何時才該做（when）。會讓問題惡化的調整（例如起球已經偏左還調成抗右）寫進 avoid。
6. 參考球友自述（目標、身體限制）與過去的數據側寫：練習要避開身體限制；自述和數據不一致時，以數據為準並溫和說明。
7. 球友提供的「規則判斷」是 App 依數據算出的初步結論，可以採用、補充或修正，修正時說明理由。
8. 使用繁體中文，語氣直接、具體，不要客套話。距離用碼、速度用 mph。`;

const COACH_SCHEMA = {
  type: "object",
  properties: {
    summary: { type: "string", description: "一兩句話總結這組球最重要的發現" },
    diagnoses: {
      type: "array",
      items: {
        type: "object",
        properties: {
          title: { type: "string" },
          evidence: { type: "array", items: { type: "string" } },
          confidence: { type: "string", enum: ["high", "medium", "low"] },
        },
        required: ["title", "evidence", "confidence"],
        additionalProperties: false,
      },
    },
    actions: {
      type: "array",
      items: {
        type: "object",
        properties: {
          priority: { type: "integer" },
          title: { type: "string" },
          how: { type: "string" },
          retest: { type: "string" },
        },
        required: ["priority", "title", "how", "retest"],
        additionalProperties: false,
      },
    },
    equipment: {
      type: "array",
      items: {
        type: "object",
        properties: { advice: { type: "string" }, reason: { type: "string" }, when: { type: "string" } },
        required: ["advice", "reason", "when"],
        additionalProperties: false,
      },
    },
    avoid: { type: "array", items: { type: "string" } },
    data_gaps: { type: "array", items: { type: "string" } },
  },
  required: ["summary", "diagnoses", "actions", "equipment", "avoid", "data_gaps"],
  additionalProperties: false,
};

function equipmentLines(e?: Equipment): string[] {
  if (!e) return ["（未填寫）"];
  const head = headName(e);
  const lines = [
    head && `桿頭：${head}`,
    e.loft && `桿面角度：${e.loft}`,
    e.adjustments && `配重／套筒設定：${e.adjustments}`,
    shaftLine(e) && `桿身：${shaftLine(e)}`,
    e.notes && `備註：${e.notes}`,
    ...specLines(e.specs),
  ].filter(Boolean) as string[];
  return lines.length ? lines : ["（未填寫）"];
}

function tempoLine(session: SimSession): string {
  const t = validTempo(session);
  if (!t) return "未提供";
  const source = t.source === "video" ? "由揮桿影片分析" : "球友輸入";
  return `上桿 ${t.backswing.toFixed(2)} 秒／下桿 ${t.downswing.toFixed(2)} 秒，比例 ${(t.backswing / t.downswing).toFixed(2)} : 1（${source}）`;
}

/** 球友檔案與數據側寫，整理成文字後交給 AI */
export interface PlayerBackground {
  profile?: string[];
  insights?: string[];
}

/** 給 AI 的完整背景：數據表、理想區間、規則判斷、球具、節奏 */
export function buildSimContext(session: SimSession, analysis: SimAnalysis, background: PlayerBackground = {}): string {
  const cs = analysis.averages.clubSpeed;
  const lines: string[] = [
    "【球友與場次】",
    `球桿：${session.club}；慣用手：${handednessLabel[session.handedness]}；設備：${session.device || "未填"}；日期：${new Date(session.createdAt).toLocaleDateString("zh-TW")}`,
    session.note ? `備註：${session.note}` : "",
    "",
    "【球友自述】",
    ...(background.profile ?? ["（未填寫球友檔案）"]),
    "",
    "【過去累積的數據側寫】",
    ...(background.insights ?? ["（沒有）"]),
    "",
    "【揮桿節奏】",
    tempoLine(session),
    "",
    "【球具配置】",
    ...equipmentLines(session.equipment),
    "",
    `【模擬器數據】共 ${analysis.shots.length} 球（方向：L＝左、R＝右）`,
  ];
  analysis.shots.forEach((s, i) => {
    const parts = SIM_FIELDS.filter((f) => s[f.key] !== undefined).map((f) => `${f.label.split(" ")[0]} ${formatValue(f.key, s[f.key])}`);
    if (s.shotType) parts.push(`球路 ${s.shotType}`);
    lines.push(`第 ${i + 1} 球：${parts.join("、")}`);
  });
  lines.push("", "【平均與理想區間】");
  for (const f of SIM_FIELDS) {
    const value = analysis.averages[f.key];
    if (value === undefined) continue;
    const range = idealRange(f.key, session.club, cs);
    const status = statusLabel(f.key, rangeStatus(value, range));
    lines.push(`${f.label}：${formatValue(f.key, value)}${range ? `（理想 ${range.text}${status ? `，${status}` : ""}）` : ""}`);
  }
  if (analysis.ballFlight) lines.push(`球路判定（逐球分類）：${analysis.ballFlight}`);
  if (analysis.flight.total > 0) lines.push(`球路分布：${analysis.flight.note}`);
  lines.push("", "【App 規則判斷】");
  if (analysis.diagnoses.length === 0) lines.push("沒有明顯問題");
  for (const d of analysis.diagnoses) lines.push(`- ${d.title}：${d.evidence.join("；")}`);
  for (const e of analysis.equipment) lines.push(`- 球具（${e.kind === "avoid" ? "避免" : e.kind === "try" ? "可嘗試" : "進階備案"}）：${e.text}`);
  return lines.filter((l, i, arr) => !(l === "" && arr[i - 1] === "")).join("\n");
}

export async function requestSimCoach(
  apiKey: string,
  session: SimSession,
  analysis: SimAnalysis,
  background: PlayerBackground = {},
): Promise<SimCoachFeedback> {
  const data = await callClaude(apiKey, {
    model: MODEL,
    max_tokens: 16000,
    system: SIM_SYSTEM_PROMPT,
    output_config: { effort: "medium", format: { type: "json_schema", schema: COACH_SCHEMA } },
    fallbacks: "default",
    messages: [
      {
        role: "user",
        content: [
          { type: "text", text: buildSimContext(session, analysis, background) },
          { type: "text", text: "請依照判斷規則，給出這組球的診斷、練習優先順序與球具建議。" },
        ],
      },
    ],
  });
  const feedback = parseJsonResponse<SimCoachFeedback>(data, "AI 教練無法處理這組數據，請檢查數字後再試。");
  feedback.actions.sort((a, b) => a.priority - b.priority);
  return feedback;
}
