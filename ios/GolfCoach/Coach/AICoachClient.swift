import Foundation

/// AI 教練的回饋。欄位對應計劃書的「主要現象 → 依據 → 下一組練習 → 複測指標」。
struct CoachFeedback: Codable, Equatable {
    var headline: String
    var evidence: [String]
    var drill: String
    var retestMetric: String
    var confidence: String
    var needsReshoot: Bool
    var reshootReason: String
    var dataGaps: [String]

    enum CodingKeys: String, CodingKey {
        case headline, evidence, drill, confidence
        case retestMetric = "retest_metric"
        case needsReshoot = "needs_reshoot"
        case reshootReason = "reshoot_reason"
        case dataGaps = "data_gaps"
    }

    var confidenceLabel: String {
        switch confidence {
        case "high": return "判斷信心：高"
        case "medium": return "判斷信心：中"
        default: return "判斷信心：低"
        }
    }

    /// 結構化輸出的 JSON Schema，保證回傳格式可直接解碼。
    static let jsonSchema: [String: Any] = [
        "type": "object",
        "additionalProperties": false,
        "required": ["headline", "evidence", "drill", "retest_metric", "confidence", "needs_reshoot", "reshoot_reason", "data_gaps"],
        "properties": [
            "headline": ["type": "string", "description": "最優先處理的一個現象，20 字以內"],
            "evidence": ["type": "array", "items": ["type": "string"], "description": "判斷依據，引用畫格或數據"],
            "drill": ["type": "string", "description": "下一組球就能做的練習，含球數與動作提示"],
            "retest_metric": ["type": "string", "description": "用同樣拍攝方式複測的指標"],
            "confidence": ["type": "string", "enum": ["high", "medium", "low"]],
            "needs_reshoot": ["type": "boolean"],
            "reshoot_reason": ["type": "string", "description": "需要重拍時說明怎麼拍；不需要時留空字串"],
            "data_gaps": ["type": "array", "items": ["type": "string"], "description": "這次資料無法判斷的項目"],
        ],
    ]
}

struct CoachKeyframe {
    var label: String
    var videoTime: Double
    var jpeg: Data
}

enum AICoachError: LocalizedError {
    case missingAPIKey
    case http(status: Int, message: String)
    case refusal
    case truncated
    case emptyResponse
    case network(String)
    case message(String)

    var errorDescription: String? {
        switch self {
        case .missingAPIKey: return "尚未設定 Claude API 金鑰，請到「設定」輸入。"
        case .http(401, _): return "API 金鑰無效，請到「設定」重新輸入。"
        case .http(429, _): return "請求太頻繁，請稍後再試。"
        case .http(let status, let message): return "AI 教練暫時無法回應（\(status)）：\(message)"
        case .refusal: return "AI 教練無法處理這段影片，請換一支影片再試。"
        case .truncated: return "AI 教練的回覆被截斷，請再試一次。"
        case .emptyResponse: return "AI 教練沒有回傳內容，請再試一次。"
        case .network(let message): return "網路連線失敗：\(message)"
        case .message(let text): return text
        }
    }
}

/// 呼叫 Claude Messages API。Swift 沒有官方 SDK，因此直接送 HTTP 請求。
struct AICoachClient {
    var apiKey: String
    var model = "claude-opus-5-5"
    var effort = "medium"

    private static let endpoint = URL(string: "https://api.anthropic.com/v1/messages")!

    func review(setup: ShotSetup, metrics: SwingMetrics, playbackSpeed: PlaybackSpeed,
                keyframes: [CoachKeyframe], equipment: BagClub? = nil,
                background: PlayerBackground? = nil, simLink: SimLink? = nil) async throws -> CoachFeedback {
        guard !apiKey.isEmpty else { throw AICoachError.missingAPIKey }

        var content: [[String: Any]] = [
            ["type": "text", "text": CoachPrompt.context(setup: setup, metrics: metrics, playbackSpeed: playbackSpeed, frameCount: keyframes.count, equipment: equipment, background: background, simLink: simLink)],
        ]
        for frame in keyframes {
            content.append(["type": "text", "text": "畫格：\(frame.label)（影片時間 \(String(format: "%.2f", frame.videoTime)) 秒）"])
            content.append([
                "type": "image",
                "source": ["type": "base64", "media_type": "image/jpeg", "data": frame.jpeg.base64EncodedString()],
            ])
        }
        content.append(["type": "text", "text": CoachPrompt.request])

        let body: [String: Any] = [
            "model": model,
            "max_tokens": 16000,
            "system": CoachPrompt.system,
            "output_config": [
                "effort": effort,
                "format": ["type": "json_schema", "schema": CoachFeedback.jsonSchema],
            ],
            // 安全分類器拒答時，由伺服器自動改用合適的模型
            "fallbacks": "default",
            "messages": [["role": "user", "content": content]],
        ]

        return try Self.parse(try await post(body))
    }

    /// 送出 Messages API 請求，回傳原始 JSON
    func post(_ body: [String: Any]) async throws -> Data {
        guard !apiKey.isEmpty else { throw AICoachError.missingAPIKey }
        var request = URLRequest(url: Self.endpoint)
        request.httpMethod = "POST"
        request.timeoutInterval = 180
        request.setValue("application/json", forHTTPHeaderField: "content-type")
        request.setValue(apiKey, forHTTPHeaderField: "x-api-key")
        request.setValue("2026-10-21", forHTTPHeaderField: "anthropic-version")
        request.setValue("server-side-fallback-2026-07-01", forHTTPHeaderField: "anthropic-beta")
        request.httpBody = try JSONSerialization.data(withJSONObject: body)
        return try await send(request)
    }

    /// 遇到 429／5xx／529 時最多重試 2 次。
    private func send(_ request: URLRequest) async throws -> Data {
        var attempt = 0
        while true {
            let data: Data
            let response: URLResponse
            do {
                (data, response) = try await URLSession.shared.data(for: request)
            } catch {
                throw AICoachError.network(error.localizedDescription)
            }
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            if (200..<300).contains(status) { return data }

            let retryable = status == 429 || status == 529 || (500..<600).contains(status)
            if retryable, attempt < 2 {
                attempt += 1
                let retryAfter = (response as? HTTPURLResponse)?
                    .value(forHTTPHeaderField: "retry-after").flatMap(Double.init) ?? pow(2, Double(attempt))
                try await Task.sleep(nanoseconds: UInt64(min(retryAfter, 20) * 1_000_000_000))
                continue
            }
            throw AICoachError.http(status: status, message: Self.errorMessage(from: data))
        }
    }

    private struct APIResponse: Decodable {
        struct Block: Decodable {
            let type: String
            let text: String?
        }
        let content: [Block]
        let stop_reason: String?
    }

    static func parse(_ data: Data) throws -> CoachFeedback {
        let response = try JSONDecoder().decode(APIResponse.self, from: data)
        switch response.stop_reason {
        case "refusal": throw AICoachError.refusal
        case "max_tokens": throw AICoachError.truncated
        default: break
        }
        let text = response.content.filter { $0.type == "text" }.compactMap(\.text).joined()
        guard let json = text.data(using: .utf8), !text.isEmpty else { throw AICoachError.emptyResponse }
        return try JSONDecoder().decode(CoachFeedback.self, from: json)
    }

    static func errorMessage(from data: Data) -> String {
        struct Envelope: Decodable {
            struct Inner: Decodable { let message: String }
            let error: Inner
        }
        return (try? JSONDecoder().decode(Envelope.self, from: data))?.error.message
            ?? String(data: data, encoding: .utf8) ?? "未知錯誤"
    }
}
