import Foundation

/// 產生可貼給其他 AI（Gemini、ChatGPT）或傳到 LINE 的 Markdown 報告，
/// 格式比照球友原本的「揮桿數據分析與球具調校紀錄」。
enum SimReport {
    static func markdown(_ session: SimSession, _ analysis: SimAnalysis, profile: [String] = []) -> String {
        let date = session.createdAt.formatted(.dateTime.year().month().day().locale(Locale(identifier: "zh-Hant-TW")))
        let cs = analysis.averages[.clubSpeed]
        var out = [
            "# 高爾夫\(session.club)揮桿數據分析紀錄（\(date)）",
            "",
            "> 由「高球教練」App 整理自模擬器實測數據，可直接提供給 AI 接續做揮桿調整或球具配置建議。",
            "",
            "## 1. 球友條件與球具配置",
            "* **球桿**：\(session.club)（\(session.handedness.label)）",
        ]
        if let e = session.equipment {
            if !e.headName.isEmpty { out.append("* **桿頭**：\(e.headName)\(e.loft.isEmpty ? "" : "，\(e.loft)")") }
            if !e.adjustments.isEmpty { out.append("* **配重／套筒**：\(e.adjustments)") }
            if !e.shaftLine.isEmpty { out.append("* **桿身**：\(e.shaftLine)") }
            if !e.notes.isEmpty { out.append("* **球具備註**：\(e.notes)") }
            out += (e.specs?.summaryLines ?? []).map { "* \($0)" }
        }
        if let t = session.validTempo {
            out.append(String(format: "* **揮桿節奏**：上桿 %.2f 秒／下桿 %.2f 秒（約 %.2f : 1）", t.backswing, t.downswing, t.ratio))
        }
        if let cs { out.append(String(format: "* **桿頭速度**：平均 %.1f mph", cs)) }
        if let flight = analysis.ballFlight { out.append("* **目前主要球路**：\(flight)") }
        if analysis.flight.total > 0 { out.append("* **球路分布**：\(analysis.flight.note)") }
        if !session.device.isEmpty { out.append("* **模擬器**：\(session.device)") }
        let selfReport = profile.filter { !$0.hasPrefix("（") }
        if !selfReport.isEmpty {
            out += ["", "**球友自述**"] + selfReport.map { "* \($0)" }
        }

        // 數據表：每球一欄＋平均＋理想區間＋狀態
        let fields = SimField.allCases.filter { f in analysis.shots.contains { $0[f] != nil } }
        out += ["", "## 2. 模擬器實測數據（\(analysis.shots.count) 球）與理想區間對照", ""]
        var header = ["數據項目"] + analysis.shots.indices.map { "第 \($0 + 1) 球" }
        if analysis.shots.count > 1 { header.append("平均") }
        header += ["理想區間", "狀態"]
        out.append("| \(header.joined(separator: " | ")) |")
        out.append("| :--- | \(Array(repeating: ":---:", count: header.count - 2).joined(separator: " | ")) | :--- |")
        for f in fields {
            let avg = analysis.averages[f] ?? SimMath.average(analysis.shots, f)
            let range = SimRanges.ideal(f, club: session.club, clubSpeed: cs)
            var row = ["**\(f.label)**"] + analysis.shots.map { f.format($0[f]) }
            if analysis.shots.count > 1 { row.append(f.format(avg)) }
            let status = SimRanges.statusLabel(f, SimRanges.status(avg, range))
            row += [range?.text ?? "—", status.isEmpty ? "—" : status]
            out.append("| \(row.joined(separator: " | ")) |")
        }
        let types = analysis.shots.compactMap(\.shotType)
        if !types.isEmpty { out += ["", "模擬器判定球路：\(types.joined(separator: "、"))"] }

        out += ["", "## 3. 核心問題診斷", ""]
        if let coach = session.coach {
            out += [coach.summary, ""]
            for (i, d) in coach.diagnoses.enumerated() {
                out.append("\(i + 1). **\(d.title)**")
                out += d.evidence.map { "   * \($0)" }
            }
        } else if !analysis.diagnoses.isEmpty {
            for (i, d) in analysis.diagnoses.enumerated() {
                out.append("\(i + 1). **\(d.title)**")
                out += d.evidence.map { "   * \($0)" }
            }
        } else {
            out.append("數據都在理想範圍附近，沒有明顯問題。")
        }

        out += ["", "## 4. 建議的調整方向", ""]
        if let coach = session.coach {
            out.append("### A. 練習優先順序")
            out += coach.actions.map { "\($0.priority). **\($0.title)**：\($0.how)（複測：\($0.retest)）" }
            if !coach.equipment.isEmpty {
                out += ["", "### B. 球具建議"] + coach.equipment.map { "* **\($0.advice)**：\($0.reason)（時機：\($0.when)）" }
            }
            if !coach.avoid.isEmpty { out += ["", "### C. 暫時避免"] + coach.avoid.map { "* \($0)" } }
            if !coach.dataGaps.isEmpty { out += ["", "### 資料不足的地方"] + coach.dataGaps.map { "* \($0)" } }
        } else {
            let advice = analysis.diagnoses.flatMap(\.advice)
            if !advice.isEmpty {
                out.append("### A. 動作與架球測試（優先執行）")
                out += advice.enumerated().map { "\($0.offset + 1). \($0.element)" }
            }
            if !analysis.equipment.isEmpty {
                out += ["", "### B. 球具"] + analysis.equipment.map { "* **\($0.tag)**：\($0.text)" }
            }
        }
        if !session.note.isEmpty { out += ["", "## 備註", session.note] }
        return out.joined(separator: "\n") + "\n"
    }
}
