import Foundation

/// 讓 AI 用網路搜尋查球桿原廠規格。和網頁版用同一套規則與回報格式。
struct ClubSpecLookup {
    var apiKey: String
    var model = "claude-opus-5-5"

    static let toolName = "report_club_specs"

    static let system = """
    你是高爾夫球具規格研究員。使用 web_search 查詢球友指定的球桿，找出原廠規格與調整方式，最後呼叫 \(toolName) 一次回報。

    規則：
    1. 優先採用原廠官網、原廠規格表；其次才是大型評測網站（例如 MyGolfSpy、Golf Digest、Golf.com）或零售商規格頁。
    2. 型號常有多個版本（標準版、Max、LS、Draw 等），要查清楚球友寫的是哪一版；名稱模糊時，以最可能的版本回報，並在 caveats 說明還有哪些版本。
    3. weights 只列配重實際能移動的方向：back＝往後（深重心）、front＝往前（低後旋）、heel＝往跟部（抗右曲）、toe＝往趾部（抗左曲）。滑軌、可互換的配重螺絲都算，固定不可調的不算。
    4. sleeveLoft／sleeveLie 依原廠套筒實際能調的項目填。sleeve 與 weightSystem 用繁體中文具體說明，例如「套筒 ±2°，共 12 種設定，可調 Lie 直立」「後方與前方各一個配重孔，原廠 9g＋4g，可互換」。
    5. 查不到的欄位填空字串或空陣列，不要猜；不確定的地方寫進 caveats，並調低 confidence。
    6. sources 只列你實際讀到、有用到的網頁。
    7. 所有說明文字用繁體中文（台灣用語），型號與規格數字保留原文。
    """

    static let schema: [String: Any] = [
        "type": "object",
        "additionalProperties": false,
        "required": ["model", "year", "lofts", "sleeve", "sleeveLoft", "sleeveLie", "weightSystem", "weights",
                     "stockShafts", "otherSpecs", "character", "caveats", "confidence", "sources"],
        "properties": [
            "model": ["type": "string", "description": "正式型號全名（含版本）"],
            "year": ["type": "string", "description": "上市年份，查不到填空字串"],
            "lofts": ["type": "array", "items": ["type": "string"], "description": "可選的出廠桿面角度"],
            "sleeve": ["type": "string", "description": "套筒調整說明，不可調填空字串"],
            "sleeveLoft": ["type": "boolean"],
            "sleeveLie": ["type": "boolean"],
            "weightSystem": ["type": "string", "description": "配重系統說明，沒有可調配重填空字串"],
            "weights": ["type": "array", "items": ["type": "string", "enum": ["back", "front", "heel", "toe"]]],
            "stockShafts": ["type": "array", "items": ["type": "string"]],
            "otherSpecs": ["type": "array", "items": ["type": "string"], "description": "體積、Lie、長度、揮桿重量等"],
            "character": ["type": "string", "description": "設計特性：適合哪類球友、球路傾向、容錯度"],
            "caveats": ["type": "array", "items": ["type": "string"]],
            "confidence": ["type": "string", "enum": ["high", "medium", "low"]],
            "sources": [
                "type": "array",
                "items": [
                    "type": "object",
                    "additionalProperties": false,
                    "required": ["title", "url"],
                    "properties": ["title": ["type": "string"], "url": ["type": "string"]],
                ],
            ],
        ],
    ]

    static func question(for club: BagClub) -> String {
        [
            "請查這支球桿的原廠規格與調整方式：",
            "球桿：\(club.club)",
            "型號：\(club.headName)",
            club.shaftLine.isEmpty ? "" : "球友目前的桿身：\(club.shaftLine)",
            "查完後呼叫 \(toolName)。",
        ].filter { !$0.isEmpty }.joined(separator: "\n")
    }

    func requestBody(messages: [[String: Any]], container: String?) -> [String: Any] {
        var body: [String: Any] = [
            "model": model,
            "max_tokens": 16000,
            "system": Self.system,
            "output_config": ["effort": "medium"],
            "fallbacks": "default",
            "tools": [
                ["type": "web_search_20260318", "name": "web_search", "max_uses": 6],
                [
                    "name": Self.toolName,
                    "description": "查完規格後呼叫一次，回報整理好的球桿規格。",
                    "strict": true,
                    "input_schema": Self.schema,
                ],
            ],
            "tool_choice": ["type": "auto"],
            "messages": messages,
        ]
        if let container { body["container"] = container }
        return body
    }

    /// 查詢規格；約 30–90 秒
    func lookup(_ club: BagClub) async throws -> ClubSpecs {
        guard !club.headName.isEmpty else { throw AICoachError.message("請先輸入廠牌和型號。") }
        let client = AICoachClient(apiKey: apiKey)
        var messages: [[String: Any]] = [["role": "user", "content": Self.question(for: club)]]
        var container: String?
        var searched: [ClubSpecs.Source] = []

        for _ in 0..<6 {
            let data = try await client.post(requestBody(messages: messages, container: container))
            guard let json = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                throw AICoachError.emptyResponse
            }
            if let id = (json["container"] as? [String: Any])?["id"] as? String { container = id }
            let content = json["content"] as? [[String: Any]] ?? []
            searched += Self.searchResults(content)
            let stop = json["stop_reason"] as? String

            if stop == "refusal" { throw AICoachError.message("AI 無法查詢這個型號，請換個寫法再試。") }
            if let call = content.first(where: { $0["type"] as? String == "tool_use" && $0["name"] as? String == Self.toolName }) {
                return try Self.normalize(call["input"], searched: searched)
            }
            if stop == "pause_turn" {
                // 伺服器端搜尋還沒做完：原封不動接回去，伺服器會接著跑
                messages.append(["role": "assistant", "content": content])
                continue
            }
            if stop == "max_tokens" { throw AICoachError.truncated }
            throw AICoachError.message("AI 沒有查到這支桿的規格，請確認廠牌、型號、版本再試。")
        }
        throw AICoachError.message("查詢花太久了，請稍後再試。")
    }

    static func searchResults(_ content: [[String: Any]]) -> [ClubSpecs.Source] {
        content
            .filter { $0["type"] as? String == "web_search_tool_result" }
            .flatMap { $0["content"] as? [[String: Any]] ?? [] }
            .compactMap { r in
                guard r["type"] as? String == "web_search_result", let url = r["url"] as? String else { return nil }
                return ClubSpecs.Source(title: r["title"] as? String ?? url, url: url)
            }
    }

    /// 把 AI 回傳內容整理成安全的格式（型別、網址都檢查過）
    static func normalize(_ input: Any?, searched: [ClubSpecs.Source] = [], now: Date = Date()) throws -> ClubSpecs {
        let o = input as? [String: Any] ?? [:]
        func str(_ key: String) -> String { (o[key] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines) }
        func strs(_ key: String) -> [String] {
            (o[key] as? [Any] ?? []).compactMap { ($0 as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }
        }
        func isHTTP(_ url: String) -> Bool { url.lowercased().hasPrefix("https://") || url.lowercased().hasPrefix("http://") }

        let model = str("model")
        guard !model.isEmpty else { throw AICoachError.message("AI 沒有查到這支桿的規格，請確認型號寫法再試。") }

        var weights: [WeightDirection] = []
        for w in strs("weights").compactMap(WeightDirection.init(rawValue:)) where !weights.contains(w) { weights.append(w) }

        var sources = (o["sources"] as? [[String: Any]] ?? []).compactMap { s -> ClubSpecs.Source? in
            let url = (s["url"] as? String ?? "").trimmingCharacters(in: .whitespaces)
            guard isHTTP(url) else { return nil }
            let title = (s["title"] as? String ?? "").trimmingCharacters(in: .whitespaces)
            return ClubSpecs.Source(title: title.isEmpty ? url : title, url: url)
        }
        if sources.isEmpty { sources = Array(searched.filter { isHTTP($0.url) }.prefix(4)) }
        var seen = Set<String>()
        sources = Array(sources.filter { seen.insert($0.url).inserted }.prefix(6))

        let confidence = ["high", "low"].contains(str("confidence")) ? str("confidence") : "medium"
        return ClubSpecs(
            model: model, year: str("year"), lofts: strs("lofts"),
            sleeve: str("sleeve"), sleeveLoft: o["sleeveLoft"] as? Bool == true, sleeveLie: o["sleeveLie"] as? Bool == true,
            weightSystem: str("weightSystem"), weights: weights,
            stockShafts: strs("stockShafts"), otherSpecs: strs("otherSpecs"), character: str("character"),
            caveats: strs("caveats"), confidence: confidence, sources: sources, fetchedAt: now
        )
    }
}
