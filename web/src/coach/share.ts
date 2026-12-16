import { buildContext } from "./prompt";
import type { PlaybackSpeed, ShotSetup, SwingMetrics } from "../types";

/** 貼到 Claude、ChatGPT、Gemini 等 App 用的提問：不用 API，用自己的訂閱 */
export const SHARE_INSTRUCTIONS = `請你當我的高爾夫教練。以下是我用手機錄的一次揮桿：姿勢數據由 App 在手機上算出（2D 單機位，可能有誤差），如果有附圖，是準備、上桿頂點、擊球附近、收桿 4 張關鍵畫格。

請用繁體中文、直接具體地回答：
1. 最該先處理的一個問題（一句話）
2. 判斷依據：引用哪張畫格或哪項數據
3. 下一組球就能做的練習：球數、動作提示、要注意的感覺
4. 複測指標：用同樣機位再拍一次時看什麼
5. 這次資料看不出來的地方；如果畫面有問題需要重拍，說明怎麼拍

單一機位看不出桿面角、桿頭路徑和擊球點，除非下面有模擬器數據，否則不要猜。`;

export function buildSharePrompt(
  setup: ShotSetup,
  metrics: SwingMetrics,
  speed: PlaybackSpeed,
  frameCount: number,
  background: string[],
  tempoNotes: string[] = [],
): string {
  const context = buildContext(setup, metrics, speed, frameCount, background, tempoNotes)
    .replace(/以下是 \d+ 張關鍵畫格：$/, `附上 ${frameCount} 張關鍵畫格（依序為準備、上桿頂點、擊球附近、收桿）。`)
    .replace(/使用者選擇不傳送畫格，請只根據數據判斷，並調低 confidence。$/, "這次沒有附圖，請只根據數據判斷。");
  return `${SHARE_INSTRUCTIONS}\n\n${context}`;
}

/** base64 JPEG 轉成可以分享的檔案 */
export function jpegFile(base64: string, name: string): File {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  return new File([bytes], name, { type: "image/jpeg" });
}
