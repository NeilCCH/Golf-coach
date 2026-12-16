import Foundation

enum CoachPrompt {
    static let system = """
    你是一位資深高爾夫教練，協助業餘球友在練習場改善揮桿。你會收到同一次揮桿的關鍵畫格（準備、上桿頂點、擊球附近、收桿），以及手機在本機用姿勢偵測算出的數據。

    判斷規則：
    1. 只根據畫格中看得到的動作和提供的數據下判斷。單一機位的 2D 影片看不出桿面角、桿頭路徑、擊球點和球路，不要推測這些數值；需要時列在 data_gaps。
    2. 只挑一個最值得先處理的現象，寫在 headline。evidence 列出依據，每一條都要指出是哪個畫格看到的，或是哪項數據。
    3. drill 給一個下一組球就能做的練習，寫清楚球數、動作提示和要注意的感覺。
    4. retest_metric 給一個能用同樣機位再拍一次、由本 App 數據或畫格驗證的指標。
    5. 姿勢偵測數據可能有誤差。數據和畫面看到的不一致時，以畫面為準，並調低 confidence。
    6. 人或球桿出框、畫面模糊、機位歪斜或遮擋太多，導致無法判斷時，needs_reshoot 設為 true，在 reshoot_reason 說明要怎麼重拍；不需要重拍時 reshoot_reason 給空字串。
    7. 使用繁體中文，語氣直接、具體、簡潔，不要客套話。
    """

    static let request = "請依照判斷規則，給出這次揮桿的回饋。"

    static func context(setup: ShotSetup, metrics: SwingMetrics, playbackSpeed: PlaybackSpeed, frameCount: Int, equipment: BagClub? = nil,
                        background: PlayerBackground? = nil, simLink: SimLink? = nil) -> String {
        func seconds(_ v: Double?) -> String { v.map { String(format: "%.2f 秒", $0) } ?? "無法計算" }
        func degrees(_ v: Double?) -> String { v.map { String(format: "%.0f°", $0) } ?? "無法計算" }
        func shift(_ v: Double?) -> String { v.map { String(format: "%+.2f", $0) } ?? "無法計算" }

        var lines = [
            "【拍攝條件】",
            "球桿：\(setup.club)；慣用手：\(setup.handedness.label)；機位：\(setup.cameraAngle.label)；練習目標：\(setup.goal)",
            "影片速度：\(playbackSpeed.label)（秒數已換算成真實時間）",
            "",
            "【姿勢偵測數據】",
            "這一球的上桿時間：\(seconds(metrics.backswingSeconds))；下桿時間：\(seconds(metrics.downswingSeconds))；節奏比：\(metrics.tempoRatio.map { String(format: "%.1f : 1", $0) } ?? "無法計算")",
        ]
        lines += background?.shotTempo ?? []
        lines += [
            "軀幹相對垂直線角度：準備 \(degrees(metrics.torsoTiltAddress))、上桿頂點 \(degrees(metrics.torsoTiltTop))、擊球 \(degrees(metrics.torsoTiltImpact))",
            "準備到擊球的頭部位移（以軀幹長度為單位，x 正值為畫面右方、y 正值為向上）：x \(shift(metrics.headShiftX))、y \(shift(metrics.headShiftY))",
            "準備到擊球的骨盆位移（同上單位）：x \(shift(metrics.hipShiftX))、y \(shift(metrics.hipShiftY))",
            "有效偵測畫格比例：\(Int(metrics.validFrameRatio * 100))%（共分析 \(metrics.analyzedFrameCount) 格）",
        ]
        if let simLines = simLink?.coachLines, !simLines.isEmpty {
            lines += ["", "【這一球的模擬器數據】（與影片同一球，以實測為準）"] + simLines
        }
        if let background {
            lines += ["", "【球友背景】（自述與過去累積的數據，供參考，不是這一球的數據；練習要避開身體限制；自述和數據不一致時以數據為準）"]
            lines += background.tempoHistory
            lines += background.profile
            lines += background.insights.filter { !$0.hasPrefix("（") }
        }
        if let equipment, !equipment.coachLines.isEmpty {
            lines.append("")
            lines.append("【球具】（只在和動作有關時參考，例如桿身太軟／太硬影響節奏）")
            lines += equipment.coachLines
        }
        if !metrics.issues.isEmpty {
            lines.append("資料品質提醒：" + metrics.issues.joined(separator: "；"))
        }
        lines.append("")
        lines.append(frameCount > 0 ? "以下是 \(frameCount) 張關鍵畫格：" : "使用者選擇不傳送畫格，請只根據數據判斷，並調低 confidence。")
        return lines.joined(separator: "\n")
    }
}
