import type { CoachFeedback, PlaybackSpeed, ShotSetup, SwingMetrics } from "../types";
import { FEEDBACK_SCHEMA, FINAL_REQUEST, SYSTEM_PROMPT, buildContext } from "./prompt";

export const MODEL = "claude-opus-5-5";
const ENDPOINT = "https://api.anthropic.com/v1/messages";

export interface Keyframe {
  label: string;
  videoTime: number;
  /** JPEG base64，不含 data: 前綴 */
  jpegBase64: string;
}

export class CoachError extends Error {}

/** 組出 Messages API 的請求內容（獨立出來方便測試）。 */
export function buildRequestBody(
  setup: ShotSetup,
  metrics: SwingMetrics,
  speed: PlaybackSpeed,
  keyframes: Keyframe[],
  background: string[] = [],
  tempoNotes: string[] = [],
) {
  const content: unknown[] = [{ type: "text", text: buildContext(setup, metrics, speed, keyframes.length, background, tempoNotes) }];
  for (const k of keyframes) {
    content.push({ type: "text", text: `畫格：${k.label}（影片時間 ${k.videoTime.toFixed(2)} 秒）` });
    content.push({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: k.jpegBase64 } });
  }
  content.push({ type: "text", text: FINAL_REQUEST });
  return {
    model: MODEL,
    max_tokens: 16000,
    system: SYSTEM_PROMPT,
    output_config: {
      effort: "medium",
      format: { type: "json_schema", schema: FEEDBACK_SCHEMA },
    },
    // 安全分類器拒答時，由伺服器自動改用合適的模型
    fallbacks: "default",
    messages: [{ role: "user", content }],
  };
}

export async function requestCoachFeedback(
  apiKey: string,
  setup: ShotSetup,
  metrics: SwingMetrics,
  speed: PlaybackSpeed,
  keyframes: Keyframe[],
  background: string[] = [],
  tempoNotes: string[] = [],
): Promise<CoachFeedback> {
  return parseResponse(await callClaude(apiKey, buildRequestBody(setup, metrics, speed, keyframes, background, tempoNotes)));
}

/** 呼叫 Messages API，處理重試與常見錯誤，回傳原始 JSON。 */
export async function callClaude(apiKey: string, requestBody: unknown): Promise<ApiResponse> {
  if (!apiKey) throw new CoachError("尚未設定 Claude API 金鑰，請到「設定」輸入。");
  const body = JSON.stringify(requestBody);

  for (let attempt = 0; ; attempt++) {
    let response: Response;
    try {
      response = await fetch(ENDPOINT, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": apiKey,
          "anthropic-version": "2026-10-21",
          "anthropic-beta": "server-side-fallback-2026-07-01",
          // 允許瀏覽器直接呼叫；金鑰只存在使用者自己的裝置
          "anthropic-dangerous-direct-browser-access": "true",
        },
        body,
      });
    } catch {
      throw new CoachError("網路連線失敗，請確認手機有網路後再試。");
    }
    if (response.ok) return (await response.json()) as ApiResponse;

    const retryable = response.status === 429 || response.status >= 500;
    if (retryable && attempt < 2) {
      const retryAfter = Number(response.headers.get("retry-after")) || 2 ** (attempt + 1);
      await new Promise((r) => setTimeout(r, Math.min(retryAfter, 20) * 1000));
      continue;
    }
    const message = await response
      .json()
      .then((j: { error?: { message?: string } }) => j.error?.message ?? "")
      .catch(() => "");
    if (response.status === 401) throw new CoachError("API 金鑰無效，請到「設定」重新輸入。");
    if (response.status === 429) throw new CoachError("請求太頻繁，請稍後再試。");
    throw new CoachError(`AI 教練暫時無法回應（${response.status}）${message ? `：${message}` : ""}`);
  }
}

export interface ApiResponse {
  content?: { type: string; text?: string }[];
  stop_reason?: string | null;
}

export function parseResponse(data: ApiResponse): CoachFeedback {
  return parseJsonResponse<CoachFeedback>(data, "AI 教練無法處理這段影片，請換一支影片再試。");
}

/** 取出結構化輸出的 JSON；拒答、截斷或格式錯誤時丟出中文訊息。 */
export function parseJsonResponse<T>(data: ApiResponse, refusalMessage: string): T {
  if (data.stop_reason === "refusal") throw new CoachError(refusalMessage);
  if (data.stop_reason === "max_tokens") throw new CoachError("AI 教練的回覆被截斷，請再試一次。");
  const text = (data.content ?? [])
    .filter((b) => b.type === "text" && b.text)
    .map((b) => b.text)
    .join("");
  if (!text) throw new CoachError("AI 教練沒有回傳內容，請再試一次。");
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new CoachError("AI 教練回傳的格式無法讀取，請再試一次。");
  }
}
