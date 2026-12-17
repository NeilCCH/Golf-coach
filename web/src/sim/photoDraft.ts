import type { SimLink } from "../types";
import type { SimShot } from "./types";

/**
 * 重新拍照讀取時，草稿只用這次讀到的數字：
 * 沒讀到的欄位留空，不沿用舊的對應資料，也不帶舊的場次連結（sessionId／simShotId）。
 * 讀取失敗或取消時呼叫端不要用這個函式，原本的對應保持不變。
 */
export function photoDraft(read: Partial<SimShot> & Record<string, unknown>): SimLink {
  const draft: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(read)) {
    if (k === "id" || k === "excluded" || k === "sessionId" || k === "simShotId") continue;
    if (v === undefined || v === null) continue;
    if (typeof v === "number" && !Number.isFinite(v)) continue;
    draft[k] = v;
  }
  return draft as SimLink;
}
