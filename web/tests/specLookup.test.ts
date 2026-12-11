import { afterEach, describe, expect, it, vi } from "vitest";
import { buildSpecRequest, lookupClubSpecs, normalizeSpecs, specLines, specsToAdjustability } from "../src/profile/specLookup";

const qi4d = {
  model: "TaylorMade Qi4D",
  year: "2026",
  lofts: ["9°", "10.5°", "12°"],
  sleeve: "套筒 ±2°，可調直立",
  sleeveLoft: true,
  sleeveLie: true,
  weightSystem: "後方與前方各一個配重孔，可互換",
  weights: ["back", "front", "sideways"],
  stockShafts: ["Fujikura Ventus"],
  otherSpecs: ["460cc"],
  character: "高容錯",
  caveats: [],
  confidence: "high",
  sources: [{ title: "TaylorMade", url: "https://www.taylormadegolf.com/qi4d" }, { title: "壞", url: "javascript:alert(1)" }],
};

afterEach(() => vi.unstubAllGlobals());

describe("球桿規格查詢", () => {
  it("請求帶 web search 與 strict 回報工具，tool_choice 為 auto", () => {
    const body = buildSpecRequest({ club: "1 號木", model: "Qi4D" }, []);
    expect(body.tools[0]).toMatchObject({ type: "web_search_20260318", name: "web_search" });
    expect(body.tools[1]).toMatchObject({ name: "report_club_specs", strict: true });
    expect(body.tool_choice).toEqual({ type: "auto" });
  });

  it("整理回傳內容：過濾不合法配重方向與非 http 網址", () => {
    const s = normalizeSpecs(qi4d);
    expect(s.weights).toEqual(["back", "front"]);
    expect(s.sources).toEqual([{ title: "TaylorMade", url: "https://www.taylormadegolf.com/qi4d" }]);
    expect(specsToAdjustability(s)).toEqual({ weights: ["back", "front"], sleeveLoft: true, sleeveLie: true });
    expect(specLines(s)[0]).toContain("TaylorMade Qi4D");
  });

  it("AI 沒列來源時改用搜尋結果", () => {
    const s = normalizeSpecs({ ...qi4d, sources: [] }, [{ title: "Review", url: "https://example.com/r" }]);
    expect(s.sources).toEqual([{ title: "Review", url: "https://example.com/r" }]);
  });

  it("pause_turn 會接著送，並帶上 container", async () => {
    const bodies: Record<string, unknown>[] = [];
    const responses = [
      { stop_reason: "pause_turn", container: { id: "c1" }, content: [{ type: "server_tool_use", name: "web_search" }] },
      { stop_reason: "tool_use", content: [{ type: "tool_use", name: "report_club_specs", input: qi4d }] },
    ];
    vi.stubGlobal("fetch", vi.fn(async (_u: string, init: RequestInit) => {
      bodies.push(JSON.parse(init.body as string));
      return new Response(JSON.stringify(responses.shift()), { status: 200 });
    }));
    const s = await lookupClubSpecs("k", { club: "1 號木", model: "Qi4D" });
    expect(s.model).toBe("TaylorMade Qi4D");
    expect(bodies).toHaveLength(2);
    expect(bodies[1].container).toBe("c1");
    expect((bodies[1].messages as unknown[]).length).toBe(2);
  });

  it("沒有回報工具就結束時給中文錯誤", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ stop_reason: "end_turn", content: [{ type: "text", text: "查不到" }] }))));
    await expect(lookupClubSpecs("k", { club: "1 號木", model: "XYZ" })).rejects.toThrow("沒有查到");
  });
});
