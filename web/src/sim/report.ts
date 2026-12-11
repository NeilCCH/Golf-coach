import { specLines } from "../profile/specLookup";
import { handednessLabel } from "../types";
import type { SimAnalysis } from "./diagnose";
import { idealRange, rangeStatus, statusLabel } from "./ranges";
import { SIM_FIELDS, formatValue, validTempo, type SimSession } from "./types";

/**
 * 產生可貼給其他 AI（Gemini、ChatGPT）或傳到 LINE 的 Markdown 報告，
 * 格式比照球友原本的「揮桿數據分析與球具調校紀錄」。
 */
export function buildMarkdownReport(session: SimSession, analysis: SimAnalysis, profile: string[] = []): string {
  const date = new Date(session.createdAt).toLocaleDateString("zh-TW", { year: "numeric", month: "long", day: "numeric" });
  const cs = analysis.averages.clubSpeed;
  const out: string[] = [
    `# 高爾夫${session.club}揮桿數據分析紀錄（${date}）`,
    "",
    "> 由「高球教練」App 整理自模擬器實測數據，可直接提供給 AI 接續做揮桿調整或球具配置建議。",
    "",
    "## 1. 球友條件與球具配置",
    `* **球桿**：${session.club}（${handednessLabel[session.handedness]}）`,
  ];
  const e = session.equipment;
  if (e?.head) out.push(`* **桿頭**：${e.head}${e.loft ? `，${e.loft}` : ""}`);
  if (e?.adjustments) out.push(`* **配重／套筒**：${e.adjustments}`);
  if (e?.shaft || e?.shaftWeight !== undefined || e?.flex) {
    out.push(`* **桿身**：${[e.shaft, e.shaftWeight !== undefined ? `${e.shaftWeight} 克` : "", e.flex].filter(Boolean).join("，")}`);
  }
  if (e?.notes) out.push(`* **球具備註**：${e.notes}`);
  for (const line of specLines(e?.specs)) out.push(`* ${line}`);
  const tempo = validTempo(session);
  if (tempo) {
    const ratio = tempo.backswing / tempo.downswing;
    out.push(`* **揮桿節奏**：上桿 ${tempo.backswing.toFixed(2)} 秒／下桿 ${tempo.downswing.toFixed(2)} 秒（約 ${ratio.toFixed(2)} : 1）`);
  }
  if (cs !== undefined) out.push(`* **桿頭速度**：平均 ${cs.toFixed(1)} mph`);
  if (analysis.ballFlight) out.push(`* **目前主要球路**：${analysis.ballFlight}`);
  if (session.device) out.push(`* **模擬器**：${session.device}`);
  const selfReport = profile.filter((l) => !l.startsWith("（"));
  if (selfReport.length) {
    out.push("", "**球友自述**");
    for (const line of selfReport) out.push(`* ${line}`);
  }

  // 數據表：每球一欄＋平均＋理想區間＋狀態
  const fields = SIM_FIELDS.filter((f) => analysis.shots.some((s) => s[f.key] !== undefined));
  out.push("", `## 2. 模擬器實測數據（${analysis.shots.length} 球）與理想區間對照`, "");
  const header = ["數據項目", ...analysis.shots.map((_, i) => `第 ${i + 1} 球`)];
  if (analysis.shots.length > 1) header.push("平均");
  header.push("理想區間", "狀態");
  out.push(`| ${header.join(" | ")} |`, `| :--- | ${header.slice(1, -1).map(() => ":---:").join(" | ")} | :--- |`);
  for (const f of fields) {
    const avg = analysis.averages[f.key] ?? average(analysis, f.key);
    const range = idealRange(f.key, session.club, cs);
    const row = [`**${f.label}**`, ...analysis.shots.map((s) => formatValue(f.key, s[f.key]))];
    if (analysis.shots.length > 1) row.push(formatValue(f.key, avg));
    row.push(range?.text ?? "—", statusLabel(f.key, rangeStatus(avg, range)) || "—");
    out.push(`| ${row.join(" | ")} |`);
  }
  const types = analysis.shots.map((s) => s.shotType).filter(Boolean);
  if (types.length) out.push("", `模擬器判定球路：${types.join("、")}`);

  out.push("", "## 3. 核心問題診斷", "");
  const coach = session.coach;
  if (coach) {
    out.push(coach.summary, "");
    coach.diagnoses.forEach((d, i) => {
      out.push(`${i + 1}. **${d.title}**`);
      for (const ev of d.evidence) out.push(`   * ${ev}`);
    });
  } else if (analysis.diagnoses.length) {
    analysis.diagnoses.forEach((d, i) => {
      out.push(`${i + 1}. **${d.title}**`);
      for (const ev of d.evidence) out.push(`   * ${ev}`);
    });
  } else {
    out.push("數據都在理想範圍附近，沒有明顯問題。");
  }

  out.push("", "## 4. 建議的調整方向", "");
  if (coach) {
    out.push("### A. 練習優先順序");
    for (const a of coach.actions) out.push(`${a.priority}. **${a.title}**：${a.how}（複測：${a.retest}）`);
    if (coach.equipment.length) {
      out.push("", "### B. 球具建議");
      for (const q of coach.equipment) out.push(`* **${q.advice}**：${q.reason}（時機：${q.when}）`);
    }
    if (coach.avoid.length) {
      out.push("", "### C. 暫時避免");
      for (const a of coach.avoid) out.push(`* ${a}`);
    }
    if (coach.data_gaps.length) {
      out.push("", "### 資料不足的地方");
      for (const g of coach.data_gaps) out.push(`* ${g}`);
    }
  } else {
    const advice = analysis.diagnoses.flatMap((d) => d.advice);
    if (advice.length) {
      out.push("### A. 動作與架球測試（優先執行）");
      advice.forEach((a, i) => out.push(`${i + 1}. ${a}`));
    }
    if (analysis.equipment.length) {
      out.push("", "### B. 球具");
      for (const q of analysis.equipment) {
        const tag = q.kind === "avoid" ? "避免" : q.kind === "try" ? "可嘗試" : "進階備案";
        out.push(`* **${tag}**：${q.text}`);
      }
    }
  }
  if (session.note) out.push("", "## 備註", session.note);
  return out.join("\n") + "\n";
}

function average(analysis: SimAnalysis, key: string): number | undefined {
  const values = analysis.shots.map((s) => s[key as keyof typeof s]).filter((v): v is number => typeof v === "number");
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : undefined;
}
