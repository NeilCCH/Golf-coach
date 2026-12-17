import Foundation
import UIKit

extension AICoachClient {
    /// 取出結構化輸出的 JSON 文字；拒答、截斷時丟出中文訊息
    static func structuredJSON(_ data: Data, refusal: String) throws -> Data {
        struct Response: Decodable {
            struct Block: Decodable { let type: String; let text: String? }
            let content: [Block]
            let stop_reason: String?
        }
        let response = try JSONDecoder().decode(Response.self, from: data)
        if response.stop_reason == "refusal" { throw AICoachError.message(refusal) }
        if response.stop_reason == "max_tokens" { throw AICoachError.truncated }
        let text = response.content.filter { $0.type == "text" }.compactMap(\.text).joined()
        guard !text.isEmpty, let json = text.data(using: .utf8) else { throw AICoachError.emptyResponse }
        return json
    }
}

enum SimCoach {
    // MARK: 拍模擬器螢幕，讀出數字

    static let readPrompt = """
    這是一張高爾夫模擬器或發射監測器的螢幕照片（或截圖）。請把畫面上每一球的數據讀出來。

    規則：
    1. 一張圖可能只有一球，也可能是多球的表格；每一球給一筆。
    2. 只填畫面上真的看得到的數字，看不到或看不清楚的欄位填 null，不要推算。
    3. 單位統一：速度 mph、距離碼（yards）、最高點英尺（ft）、角度度、轉速 rpm、飛行時間秒。畫面是公尺、km/h 或 m/s 時請換算，並在 unit_notes 說明。
    4. 左右方向一律「右為正、左為負」：例如 Launch H「4.8° L」填 -4.8，Spin Axis「7.3° R」填 7.3，Lateral「22.2 L」填 -22.2。有些機器用 +/- 表示方向，請依該機器的說明判斷，無法確定時在 unit_notes 註明。
    5. 欄位對照：Club Speed→clubSpeed、Ball Speed→ballSpeed、Smash Factor→smash、Attack Angle/AOA→aoa、Launch Angle/Launch V/VLA→launchV、Launch Direction/Launch H/HLA→launchH、Spin Loft→spinLoft、Spin Rate/Back Spin→spin、Spin Axis→spinAxis、Club Path→clubPath、Face Angle/Face to Target→faceAngle、Dynamic Loft→dynamicLoft、Height/Apex→height、Flight Time/Hang Time→flightTime、Carry→carry、Roll/Run→roll、Total→total、Lateral/Side/Offline→lateral、Shot Type→shotType。
    """

    static var readSchema: [String: Any] {
        let numberOrNull: [String: Any] = ["anyOf": [["type": "number"], ["type": "null"]]]
        var props: [String: Any] = Dictionary(uniqueKeysWithValues: SimField.allCases.map { ($0.rawValue, numberOrNull as Any) })
        props["shotType"] = ["anyOf": [["type": "string"], ["type": "null"]]]
        return [
            "type": "object",
            "additionalProperties": false,
            "required": ["shots", "unit_notes"],
            "properties": [
                "shots": [
                    "type": "array",
                    "items": [
                        "type": "object",
                        "additionalProperties": false,
                        "required": SimField.allCases.map(\.rawValue) + ["shotType"],
                        "properties": props,
                    ],
                ],
                "unit_notes": ["type": "string"],
            ],
        ]
    }

    /// 照片縮小成 JPEG（長邊最多 1600 像素，省流量也夠看清楚數字）
    static func jpeg(from image: UIImage, maxDimension: CGFloat = 1600) -> Data? {
        let scale = min(1, maxDimension / max(image.size.width, image.size.height))
        let size = CGSize(width: (image.size.width * scale).rounded(), height: (image.size.height * scale).rounded())
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let resized = UIGraphicsImageRenderer(size: size, format: format).image { _ in image.draw(in: CGRect(origin: .zero, size: size)) }
        return resized.jpegData(compressionQuality: 0.85)
    }

    /// 把 AI 讀出的 JSON 轉成每一球（只保留有效數字）
    static func parseShots(_ json: Data) throws -> (shots: [SimShot], notes: String) {
        guard let object = try JSONSerialization.jsonObject(with: json) as? [String: Any] else { throw AICoachError.emptyResponse }
        let raw = object["shots"] as? [[String: Any]] ?? []
        let shots = raw.map { r -> SimShot in
            var shot = SimShot()
            for f in SimField.allCases {
                if let n = r[f.rawValue] as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID(), n.doubleValue.isFinite { shot[f] = n.doubleValue }
            }
            if let t = (r["shotType"] as? String)?.trimmingCharacters(in: .whitespaces), !t.isEmpty { shot.shotType = t }
            return shot
        }
        return (shots, object["unit_notes"] as? String ?? "")
    }

    static func readPhotos(apiKey: String, jpegs: [Data]) async throws -> (shots: [SimShot], notes: String) {
        var content: [[String: Any]] = []
        for (i, data) in jpegs.enumerated() {
            if jpegs.count > 1 { content.append(["type": "text", "text": "第 \(i + 1) 張"]) }
            content.append(["type": "image", "source": ["type": "base64", "media_type": "image/jpeg", "data": data.base64EncodedString()]])
        }
        content.append(["type": "text", "text": readPrompt])
        let body: [String: Any] = [
            "model": "claude-opus-5-5",
            "max_tokens": 8000,
            "output_config": ["effort": "low", "format": ["type": "json_schema", "schema": readSchema]],
            "fallbacks": "default",
            "messages": [["role": "user", "content": content]],
        ]
        let data = try await AICoachClient(apiKey: apiKey).post(body)
        return try parseShots(try AICoachClient.structuredJSON(data, refusal: "無法讀取這張照片，請改用手動輸入。"))
    }

    // MARK: 模擬器數據的 AI 教練

    static let system = """
    你是一位資深高爾夫教練兼球具調校師（club fitter），根據模擬器數據、揮桿節奏與球具配置，給業餘球友具體可執行的建議。

    判斷規則：
    1. 先看擊球品質（打點、擊球效率），再看方向（路徑、桿面），最後才談球具。打點和路徑還沒穩定前，不要把問題歸咎於球具。
    2. 數據之間互相矛盾時要點出來並解釋物理原因（例如上打、後旋夾角小，後旋卻很高，代表打點偏低的齒輪效應）。
    3. diagnoses 每一項的 evidence 都要引用實際數字。資料不足以判斷的寫進 data_gaps，不要猜。
    4. actions 依優先順序排列，最多 4 項，每項寫清楚怎麼做（球數、動作提示）和用哪個模擬器數字驗證（retest）。
    5. equipment 只給和數據一致的建議，並寫明何時才該做（when）。會讓問題惡化的調整（例如起球已經偏左還調成抗右）寫進 avoid。
    6. 參考球友自述（目標、身體限制）與過去的數據側寫：練習要避開身體限制；自述和數據不一致時，以數據為準並溫和說明。
    7. 球友提供的「規則判斷」是 App 依數據算出的初步結論，可以採用、補充或修正，修正時說明理由。
    8. 使用繁體中文，語氣直接、具體，不要客套話。距離用碼、速度用 mph。
    """

    static let coachSchema: [String: Any] = [
        "type": "object",
        "additionalProperties": false,
        "required": ["summary", "diagnoses", "actions", "equipment", "avoid", "data_gaps"],
        "properties": [
            "summary": ["type": "string", "description": "一兩句話總結這組球最重要的發現"],
            "diagnoses": ["type": "array", "items": [
                "type": "object", "additionalProperties": false, "required": ["title", "evidence", "confidence"],
                "properties": [
                    "title": ["type": "string"],
                    "evidence": ["type": "array", "items": ["type": "string"]],
                    "confidence": ["type": "string", "enum": ["high", "medium", "low"]],
                ],
            ]],
            "actions": ["type": "array", "items": [
                "type": "object", "additionalProperties": false, "required": ["priority", "title", "how", "retest"],
                "properties": [
                    "priority": ["type": "integer"], "title": ["type": "string"],
                    "how": ["type": "string"], "retest": ["type": "string"],
                ],
            ]],
            "equipment": ["type": "array", "items": [
                "type": "object", "additionalProperties": false, "required": ["advice", "reason", "when"],
                "properties": ["advice": ["type": "string"], "reason": ["type": "string"], "when": ["type": "string"]],
            ]],
            "avoid": ["type": "array", "items": ["type": "string"]],
            "data_gaps": ["type": "array", "items": ["type": "string"]],
        ],
    ]

    static func tempoLine(_ session: SimSession) -> String {
        guard let t = session.validTempo else { return "未提供" }
        return String(format: "上桿 %.2f 秒／下桿 %.2f 秒，比例 %.2f : 1", t.backswing, t.downswing, t.ratio) + (t.fromVideo ? "（由揮桿影片分析）" : "（球友輸入）")
    }

    /// 給 AI 的完整背景：數據表、理想區間、規則判斷、球具、節奏
    static func context(_ session: SimSession, _ analysis: SimAnalysis, background: PlayerBackground) -> String {
        let cs = analysis.averages[.clubSpeed]
        var lines = [
            "【球友與場次】",
            "球桿：\(session.club)；慣用手：\(session.handedness.label)；設備：\(session.device.isEmpty ? "未填" : session.device)；日期：\(session.createdAt.formatted(date: .numeric, time: .omitted))",
            session.note.isEmpty ? "" : "備註：\(session.note)",
            "",
            "【球友自述】",
        ]
        lines += background.profile
        lines += ["", "【過去累積的數據側寫】"] + background.insights
        lines += ["", "【揮桿節奏】", tempoLine(session), "", "【球具配置】"]
        let equipment = session.equipment?.coachLines ?? []
        lines += equipment.isEmpty ? ["（未填寫）"] : equipment
        lines += ["", "【模擬器數據】共 \(analysis.shots.count) 球（方向：L＝左、R＝右）"]
        for (i, s) in analysis.shots.enumerated() {
            var parts = SimField.allCases.compactMap { f in s[f].map { "\(f.shortLabel) \(f.format($0))" } }
            if let t = s.shotType { parts.append("球路 \(t)") }
            lines.append("第 \(i + 1) 球：\(parts.joined(separator: "、"))")
        }
        lines += ["", "【平均與理想區間】"]
        for f in SimField.allCases {
            guard let value = analysis.averages[f] else { continue }
            let range = SimRanges.ideal(f, club: session.club, clubSpeed: cs)
            let status = SimRanges.statusLabel(f, SimRanges.status(value, range))
            lines.append("\(f.label)：\(f.format(value))" + (range.map { "（理想 \($0.text)\(status.isEmpty ? "" : "，\(status)")）" } ?? ""))
        }
        if let flight = analysis.ballFlight { lines.append("球路判定（逐球分類）：\(flight)") }
        if analysis.flight.total > 0 { lines.append("球路分布：\(analysis.flight.note)") }
        lines += ["", "【App 規則判斷】"]
        if analysis.diagnoses.isEmpty { lines.append("沒有明顯問題") }
        for d in analysis.diagnoses { lines.append("- \(d.title)：\(d.evidence.joined(separator: "；"))") }
        for e in analysis.equipment { lines.append("- 球具（\(e.tag)）：\(e.text)") }
        // 去掉連續空行
        var out: [String] = []
        for l in lines where !(l.isEmpty && (out.last?.isEmpty ?? false)) { out.append(l) }
        return out.joined(separator: "\n")
    }

    static func requestCoach(apiKey: String, session: SimSession, analysis: SimAnalysis, background: PlayerBackground) async throws -> SimCoachFeedback {
        let body: [String: Any] = [
            "model": "claude-opus-5-5",
            "max_tokens": 16000,
            "system": system,
            "output_config": ["effort": "medium", "format": ["type": "json_schema", "schema": coachSchema]],
            "fallbacks": "default",
            "messages": [[
                "role": "user",
                "content": [
                    ["type": "text", "text": context(session, analysis, background: background)],
                    ["type": "text", "text": "請依照判斷規則，給出這組球的診斷、練習優先順序與球具建議。"],
                ],
            ]],
        ]
        let data = try await AICoachClient(apiKey: apiKey).post(body)
        var feedback = try JSONDecoder().decode(
            SimCoachFeedback.self,
            from: try AICoachClient.structuredJSON(data, refusal: "AI 教練無法處理這組數據，請檢查數字後再試。")
        )
        feedback.actions.sort { $0.priority < $1.priority }
        return feedback
    }
}
