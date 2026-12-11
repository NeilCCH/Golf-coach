import { CoachError, MODEL, callClaude } from "../coach/client";
import type { Adjustability, ClubSpecs, WeightDirection } from "../sim/types";

/** 球友輸入的查詢條件 */
export interface SpecQuery {
  club: string;
  model: string;
  shaft?: string;
}

const TOOL_NAME = "report_club_specs";
const WEIGHTS: WeightDirection[] = ["back", "front", "heel", "toe"];

const SPEC_SYSTEM = `你是高爾夫球具規格研究員。使用 web_search 查詢球友指定的球桿，找出原廠規格與調整方式，最後呼叫 ${TOOL_NAME} 一次回報。

規則：
1. 優先採用原廠官網、原廠規格表；其次才是大型評測網站（例如 MyGolfSpy、Golf Digest、Golf.com）或零售商規格頁。
2. 型號常有多個版本（標準版、Max、LS、Draw 等），要查清楚球友寫的是哪一版；名稱模糊時，以最可能的版本回報，並在 caveats 說明還有哪些版本。
3. weights 只列配重實際能移動的方向：back＝往後（深重心）、front＝往前（低後旋）、heel＝往跟部（抗右曲）、toe＝往趾部（抗左曲）。滑軌、可互換的配重螺絲都算，固定不可調的不算。
4. sleeveLoft／sleeveLie 依原廠套筒實際能調的項目填。sleeve 與 weightSystem 用繁體中文具體說明，例如「套筒 ±2°，共 12 種設定，可調 Lie 直立」「後方與前方各一個配重孔，原廠 9g＋4g，可互換」。
5. 查不到的欄位填空字串或空陣列，不要猜；不確定的地方寫進 caveats，並調低 confidence。
6. sources 只列你實際讀到、有用到的網頁。
7. 所有說明文字用繁體中文（台灣用語），型號與規格數字保留原文。`;

const SPEC_SCHEMA = {
  type: "object",
  properties: {
    model: { type: "string", description: "正式型號全名（含版本）" },
    year: { type: "string", description: "上市年份，查不到填空字串" },
    lofts: { type: "array", items: { type: "string" }, description: "可選的出廠桿面角度" },
    sleeve: { type: "string", description: "套筒調整說明，不可調填空字串" },
    sleeveLoft: { type: "boolean" },
    sleeveLie: { type: "boolean" },
    weightSystem: { type: "string", description: "配重系統說明，沒有可調配重填空字串" },
    weights: { type: "array", items: { type: "string", enum: WEIGHTS } },
    stockShafts: { type: "array", items: { type: "string" } },
    otherSpecs: { type: "array", items: { type: "string" }, description: "體積、Lie、長度、揮桿重量等" },
    character: { type: "string", description: "設計特性：適合哪類球友、球路傾向、容錯度" },
    caveats: { type: "array", items: { type: "string" } },
    confidence: { type: "string", enum: ["high", "medium", "low"] },
    sources: {
      type: "array",
      items: {
        type: "object",
        properties: { title: { type: "string" }, url: { type: "string" } },
        required: ["title", "url"],
        additionalProperties: false,
      },
    },
  },
  required: [
    "model", "year", "lofts", "sleeve", "sleeveLoft", "sleeveLie", "weightSystem", "weights",
    "stockShafts", "otherSpecs", "character", "caveats", "confidence", "sources",
  ],
  additionalProperties: false,
};

export function buildSpecRequest(query: SpecQuery, messages: unknown[]) {
  return {
    model: MODEL,
    max_tokens: 16000,
    system: SPEC_SYSTEM,
    output_config: { effort: "medium" },
    fallbacks: "default",
    tools: [
      { type: "web_search_20260318", name: "web_search", max_uses: 6 },
      {
        name: TOOL_NAME,
        description: "查完規格後呼叫一次，回報整理好的球桿規格。",
        strict: true,
        input_schema: SPEC_SCHEMA,
      },
    ],
    tool_choice: { type: "auto" },
    messages,
  };
}

export function specQuestion(query: SpecQuery): string {
  return [
    `請查這支球桿的原廠規格與調整方式：`,
    `球桿：${query.club}`,
    `型號：${query.model}`,
    query.shaft ? `球友目前的桿身：${query.shaft}` : "",
    `查完後呼叫 ${TOOL_NAME}。`,
  ].filter(Boolean).join("\n");
}

interface Block {
  type: string;
  name?: string;
  input?: unknown;
  content?: unknown;
}

interface SpecResponse {
  content?: Block[];
  stop_reason?: string | null;
  container?: { id?: string } | null;
}

/** 讓 AI 上網查球桿規格。需要 30–90 秒。 */
export async function lookupClubSpecs(apiKey: string, query: SpecQuery): Promise<ClubSpecs> {
  if (!query.model.trim()) throw new CoachError("請先輸入型號。");
  const messages: unknown[] = [{ role: "user", content: specQuestion(query) }];
  const searched: { title: string; url: string }[] = [];
  let container: string | undefined;

  for (let round = 0; round < 6; round++) {
    const body: Record<string, unknown> = buildSpecRequest(query, messages);
    if (container) body.container = container;
    const data = (await callClaude(apiKey, body)) as SpecResponse;
    if (data.container?.id) container = data.container.id;
    searched.push(...searchResults(data.content ?? []));

    if (data.stop_reason === "refusal") throw new CoachError("AI 無法查詢這個型號，請換個寫法再試。");
    const call = (data.content ?? []).find((b) => b.type === "tool_use" && b.name === TOOL_NAME);
    if (call) return normalizeSpecs(call.input, searched);
    if (data.stop_reason === "pause_turn") {
      // 伺服器端搜尋還沒做完：原封不動接回去，伺服器會接著跑
      messages.push({ role: "assistant", content: data.content ?? [] });
      continue;
    }
    if (data.stop_reason === "max_tokens") throw new CoachError("查詢內容太長被截斷，請再試一次。");
    throw new CoachError("AI 沒有查到這支桿的規格，請確認型號寫法（品牌＋型號＋版本）再試。");
  }
  throw new CoachError("查詢花太久了，請稍後再試。");
}

/** 從 web_search 結果裡收集網址，當作 AI 沒列來源時的備用 */
function searchResults(content: Block[]): { title: string; url: string }[] {
  const out: { title: string; url: string }[] = [];
  for (const b of content) {
    if (b.type !== "web_search_tool_result" || !Array.isArray(b.content)) continue;
    for (const r of b.content as { type?: string; title?: string; url?: string }[]) {
      if (r.type === "web_search_result" && r.url) out.push({ title: r.title ?? r.url, url: r.url });
    }
  }
  return out;
}

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const strs = (v: unknown) => (Array.isArray(v) ? v.map(str).filter(Boolean) : []);
const isHttp = (u: string) => /^https?:\/\//i.test(u);

/** 把 AI 回傳的內容整理成安全的格式（型別、網址都檢查過） */
export function normalizeSpecs(input: unknown, searched: { title: string; url: string }[] = []): ClubSpecs {
  const o = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const weights = strs(o.weights).filter((w): w is WeightDirection => (WEIGHTS as string[]).includes(w));
  let sources = (Array.isArray(o.sources) ? o.sources : [])
    .map((s) => ({ title: str((s as Record<string, unknown>)?.title), url: str((s as Record<string, unknown>)?.url) }))
    .filter((s) => isHttp(s.url));
  if (!sources.length) sources = searched.filter((s) => isHttp(s.url)).slice(0, 4);
  const seen = new Set<string>();
  sources = sources.filter((s) => !seen.has(s.url) && seen.add(s.url)).slice(0, 6);
  const confidence = o.confidence === "high" || o.confidence === "low" ? o.confidence : "medium";
  const model = str(o.model);
  if (!model) throw new CoachError("AI 沒有查到這支桿的規格，請確認型號寫法再試。");
  return {
    model,
    year: str(o.year),
    lofts: strs(o.lofts),
    sleeve: str(o.sleeve),
    sleeveLoft: o.sleeveLoft === true,
    sleeveLie: o.sleeveLie === true,
    weightSystem: str(o.weightSystem),
    weights: [...new Set(weights)],
    stockShafts: strs(o.stockShafts),
    otherSpecs: strs(o.otherSpecs),
    character: str(o.character),
    caveats: strs(o.caveats),
    confidence,
    sources: sources.map((s) => ({ title: s.title || s.url, url: s.url })),
    fetchedAt: new Date().toISOString(),
  };
}

export function specsToAdjustability(specs: ClubSpecs): Adjustability {
  return { weights: specs.weights, sleeveLoft: specs.sleeveLoft, sleeveLie: specs.sleeveLie };
}

/** 交給 AI 教練與報告用的規格摘要 */
export function specLines(specs?: ClubSpecs): string[] {
  if (!specs) return [];
  return [
    `原廠規格（AI 網路查詢，可信度 ${confidenceLabel[specs.confidence]}）：${specs.model}${specs.year ? `（${specs.year}）` : ""}`,
    specs.lofts.length ? `可選桿面角度：${specs.lofts.join("、")}` : "",
    specs.sleeve ? `套筒：${specs.sleeve}` : "套筒：不可調或未查到",
    specs.weightSystem ? `配重系統：${specs.weightSystem}` : "配重：不可調或未查到",
    specs.character ? `設計特性：${specs.character}` : "",
  ].filter(Boolean);
}

export const confidenceLabel: Record<ClubSpecs["confidence"], string> = { high: "高", medium: "中", low: "低" };
