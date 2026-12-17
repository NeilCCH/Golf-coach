import Foundation

/// 五球練習：從同一天、同一支桿的影片挑最多五球細看，整組數字另外統計。
/// 邏輯與網頁版 web/src/practice/fiveBall.ts 相同。
enum FiveBall {
    static let maxPick = 5

    /// 一組練習＝同一天、同一支球桿的揮桿影片
    struct Group: Equatable {
        var day: Date
        var club: String
        var shots: [ShotRecord]
    }

    /// 一球用來挑選和統計的數字；沒有的欄位就是 nil，不當成 0
    struct Ball: Equatable {
        var shot: ShotRecord
        /// 節奏比（上桿÷下桿），用自填設備或校正後的節奏
        var ratio: Double?
        var clubSpeed: Double?
        /// true＝模擬器實測；false＝影片估計
        var speedMeasured = false
        /// 只用模擬器實測的 Carry
        var carry: Double?
        /// 模擬器出球方向（度，負＝左）
        var launchH: Double?

        var id: UUID { shot.id }

        /// 有揮桿分析或模擬器數據的球才能挑
        var usable: Bool {
            if let m = shot.metrics, m.hasSwing { return true }
            return clubSpeed != nil || carry != nil || launchH != nil
        }
    }

    enum Mode: String, Codable, CaseIterable, Identifiable {
        case recommend, manual, random
        var id: String { rawValue }
        var label: String {
            switch self {
            case .recommend: return "系統推薦"
            case .manual: return "自己選"
            case .random: return "隨機抽"
            }
        }
    }

    struct Reason: Codable, Equatable, Hashable {
        var text: String
        /// 影片觀察、模擬器數據、影片估計、自己挑選、隨機
        var source: String
    }

    struct Pick: Codable, Equatable, Identifiable {
        var id: UUID
        var reasons: [Reason]
    }

    static let replacedText = "你換上的球"

    // MARK: 分組與數字

    /// 同一天、同一支桿分成一組，新的在前
    static func groups(_ shots: [ShotRecord]) -> [Group] {
        var order: [String] = []
        var map: [String: Group] = [:]
        for s in shots {
            let day = DailyReport.startOfDay(s.createdAt)
            let key = "\(day.timeIntervalSince1970)|\(s.setup.club)"
            if map[key] == nil {
                order.append(key)
                map[key] = Group(day: day, club: s.setup.club, shots: [])
            }
            map[key]?.shots.append(s)
        }
        var out: [Group] = []
        for key in order {
            guard var g = map[key] else { continue }
            g.shots.sort { $0.createdAt < $1.createdAt }
            out.append(g)
        }
        out.sort { $0.day > $1.day }
        return out
    }

    static func group(_ shots: [ShotRecord], day: Date, club: String) -> Group {
        let start = DailyReport.startOfDay(day)
        var list: [ShotRecord] = []
        for s in shots where s.setup.club == club && DailyReport.startOfDay(s.createdAt) == start { list.append(s) }
        list.sort { $0.createdAt < $1.createdAt }
        return Group(day: start, club: club, shots: list)
    }

    static func balls(_ group: Group, allShots: [ShotRecord], sims: [SimSession], profileDriverCarry: String?) -> [Ball] {
        var out: [Ball] = []
        for shot in group.shots {
            var b = Ball(shot: shot)
            if let m = shot.metrics, m.hasSwing, let t = TempoCorrection.effective(shot, videos: allShots), t.ratio.isFinite {
                b.ratio = t.ratio
            }
            if let speed = shot.simLink?.clubSpeed {
                b.clubSpeed = speed
                b.speedMeasured = true
            } else if let est = SpeedEstimator.estimate(for: shot, videos: allShots, sims: sims, profileDriverCarry: profileDriverCarry)?.clubSpeed?.value,
                      est.isFinite {
                b.clubSpeed = est
                b.speedMeasured = false
            }
            b.carry = shot.simLink?.carry
            b.launchH = shot.simLink?.values[.launchH]
            out.append(b)
        }
        return out
    }

    // MARK: 挑球

    private static func median(_ v: [Double]) -> Double {
        let s = v.sorted()
        let m = s.count / 2
        return s.count % 2 == 1 ? s[m] : (s[m - 1] + s[m]) / 2
    }

    private struct Picker {
        var reason: Reason
        /// 分數越小越優先；沒有資料回傳 nil
        var score: (Ball) -> Double?
        /// 至少要幾球有資料才有意義
        var min: Int
        /// 理由要看挑中的是哪一球時用
        var reasonFor: ((Ball) -> Reason)? = nil
    }

    /// 系統推薦：依序挑「最接近目標、表現典型、偏差最明顯」，再補速度和距離，最多五球。
    /// 一球符合好幾個理由時合併顯示，不重複佔名額。資料不夠時用最近打的球補滿。
    static func recommend(_ balls: [Ball]) -> [Pick] {
        let usable = balls.filter(\.usable)
        if usable.isEmpty { return [] }
        if usable.count == 1 {
            return [Pick(id: usable[0].id, reasons: [Reason(text: "這組只有這一球可以分析", source: "影片觀察")])]
        }
        var ratios: [Double] = []
        var carries: [Double] = []
        var dirCount = 0
        for b in usable {
            if let r = b.ratio { ratios.append(r) }
            if let c = b.carry { carries.append(c) }
            if b.launchH != nil { dirCount += 1 }
        }
        let ratioMid: Double = ratios.isEmpty ? 0 : median(ratios)
        let carryMid: Double = carries.isEmpty ? 0 : median(carries)
        let hasDir = dirCount >= 2
        let hasCarry = carries.count >= 2

        var pickers: [Picker] = []
        if hasDir {
            pickers.append(Picker(reason: Reason(text: "出球方向最正", source: "模擬器數據"), score: { b in b.launchH.map { abs($0) } }, min: 2))
        } else {
            pickers.append(Picker(reason: Reason(text: "節奏最接近 3 : 1", source: "影片觀察"), score: { b in b.ratio.map { abs($0 - 3) } }, min: 2))
        }
        if hasCarry {
            pickers.append(Picker(reason: Reason(text: "距離最典型（最接近這組中位數）", source: "模擬器數據"), score: { b in b.carry.map { abs($0 - carryMid) } }, min: 3))
        } else {
            pickers.append(Picker(reason: Reason(text: "節奏最典型（最接近這組中位數）", source: "影片觀察"), score: { b in b.ratio.map { abs($0 - ratioMid) } }, min: 3))
        }
        if hasDir {
            pickers.append(Picker(reason: Reason(text: "出球方向偏差最明顯", source: "模擬器數據"), score: { b in b.launchH.map { -abs($0) } }, min: 2))
        } else {
            pickers.append(Picker(reason: Reason(text: "節奏和這組差最多", source: "影片觀察"), score: { b in b.ratio.map { -abs($0 - ratioMid) } }, min: 3))
        }
        pickers.append(Picker(
            reason: Reason(text: "桿頭速度最快", source: "影片估計"), score: { b in b.clubSpeed.map { -$0 } }, min: 2,
            reasonFor: { b in Reason(text: "桿頭速度最快", source: b.speedMeasured ? "模擬器數據" : "影片估計") }
        ))
        if hasCarry {
            pickers.append(Picker(reason: Reason(text: "飛得最遠", source: "模擬器數據"), score: { b in b.carry.map { -$0 } }, min: 2))
        }

        var picks: [Pick] = []
        for p in pickers {
            var have = 0
            var best: Ball?
            var bestScore = Double.infinity
            for b in usable {
                guard let s = p.score(b) else { continue }
                have += 1
                if s < bestScore {
                    best = b
                    bestScore = s
                }
            }
            guard have >= p.min, let best else { continue }
            let reason = p.reasonFor?(best) ?? p.reason
            if let i = picks.firstIndex(where: { $0.id == best.id }) {
                picks[i].reasons.append(reason)
            } else if picks.count < maxPick {
                picks.append(Pick(id: best.id, reasons: [reason]))
            }
        }
        // 名額沒滿：用最近打的球補
        var rest: [Ball] = []
        for b in usable where !picks.contains(where: { $0.id == b.id }) { rest.append(b) }
        rest.sort { $0.shot.createdAt > $1.shot.createdAt }
        for b in rest {
            if picks.count >= maxPick { break }
            picks.append(Pick(id: b.id, reasons: [Reason(text: "補足樣本：時間較近的一球", source: "影片觀察")]))
        }
        return picks
    }

    /// 隨機抽最多五球，不重複；random 可換成固定序列方便測試（回傳 0..<1）
    static func randomPick(_ balls: [Ball], random: () -> Double = { Double.random(in: 0..<1) }) -> [Pick] {
        var pool: [UUID] = []
        for b in balls where b.usable { pool.append(b.id) }
        if pool.count > 1 {
            for i in stride(from: pool.count - 1, to: 0, by: -1) {
                let j = min(i, Int(random() * Double(i + 1)))
                pool.swapAt(i, j)
            }
        }
        var out: [Pick] = []
        for id in pool.prefix(maxPick) { out.append(Pick(id: id, reasons: [Reason(text: "隨機抽中", source: "隨機")])) }
        return out
    }

    /// 把已選的某一球換成另一球；換上的球標明是自己換的
    static func replace(_ picks: [Pick], _ oldID: UUID, with newID: UUID) -> [Pick] {
        if picks.contains(where: { $0.id == newID }) { return picks }
        var out = picks
        if let i = out.firstIndex(where: { $0.id == oldID }) {
            out[i] = Pick(id: newID, reasons: [Reason(text: replacedText, source: "自己挑選")])
        }
        return out
    }

    /// 自己選：勾選或取消，最多五球
    static func toggle(_ picks: [Pick], _ id: UUID) -> [Pick] {
        if picks.contains(where: { $0.id == id }) { return picks.filter { $0.id != id } }
        if picks.count >= maxPick { return picks }
        return picks + [Pick(id: id, reasons: [Reason(text: "你選的球", source: "自己挑選")])]
    }

    /// 已存的選擇在資料變動後仍要有效：刪掉的球、不能分析的球拿掉
    static func valid(_ picks: [Pick], _ balls: [Ball]) -> [Pick] {
        var ok = Set<UUID>()
        for b in balls where b.usable { ok.insert(b.id) }
        var seen = Set<UUID>()
        var out: [Pick] = []
        for p in picks where ok.contains(p.id) && !seen.contains(p.id) {
            seen.insert(p.id)
            out.append(p)
        }
        return Array(out.prefix(maxPick))
    }

    // MARK: 統計與說明

    private static func f1(_ v: Double) -> String { String(format: "%.1f", v) }
    private static func f0(_ v: Double) -> String { String(format: "%.0f", v) }

    /// 整組統計：用這組所有能分析的球，不只挑出來的五球。每一項都標明有幾球有這個數據。
    static func stats(_ balls: [Ball]) -> [String] {
        let usable = balls.filter(\.usable)
        var lines: [String] = []
        let skipped = balls.count - usable.count
        lines.append("這組共 \(balls.count) 支影片，可分析 \(usable.count) 球" + (skipped > 0 ? "（\(skipped) 支尚未分析或沒有揮桿數據）" : ""))

        var ratios: [Double] = []
        var speeds: [Double] = []
        var measured = 0
        var carries: [Double] = []
        var dirs: [Double] = []
        for b in usable {
            if let r = b.ratio { ratios.append(r) }
            if let s = b.clubSpeed {
                speeds.append(s)
                if b.speedMeasured { measured += 1 }
            }
            if let c = b.carry { carries.append(c) }
            if let d = b.launchH { dirs.append(d) }
        }
        if let lo = ratios.min(), let hi = ratios.max() {
            let avg = ratios.reduce(0, +) / Double(ratios.count)
            lines.append("有節奏數據的 \(ratios.count) 球：平均 \(f1(avg)) : 1" + (ratios.count >= 2 ? "（\(f1(lo))–\(f1(hi))）" : ""))
        }
        if !speeds.isEmpty {
            let avg = speeds.reduce(0, +) / Double(speeds.count)
            let note: String
            if measured == speeds.count { note = "模擬器實測" }
            else if measured == 0 { note = "影片估計" }
            else { note = "\(measured) 球實測、\(speeds.count - measured) 球影片估計" }
            lines.append("有桿頭速度的 \(speeds.count) 球：平均 \(f0(avg)) mph（\(note)）")
        }
        if let lo = carries.min(), let hi = carries.max() {
            let avg = carries.reduce(0, +) / Double(carries.count)
            lines.append("有模擬器 Carry 的 \(carries.count) 球：平均 \(f0(avg)) 碼" + (carries.count >= 2 ? "，最遠和最近差 \(f0(hi - lo)) 碼" : ""))
        }
        if !dirs.isEmpty {
            let left = dirs.filter { $0 < -2 }.count
            let right = dirs.filter { $0 > 2 }.count
            let straight = dirs.count - left - right
            var parts: [String] = []
            if left > 0 { parts.append("\(left) 球偏左") }
            if right > 0 { parts.append("\(right) 球偏右") }
            if straight > 0 { parts.append("\(straight) 球大致正（左右 2° 內）") }
            lines.append("有出球方向數據的 \(dirs.count) 球中，" + parts.joined(separator: "、"))
        }
        return lines
    }

    /// 說明這幾球是怎麼來的，避免把挑過的樣本當成整體表現
    static func sampleNote(_ mode: Mode, _ picks: [Pick], usableCount: Int) -> String {
        let n = picks.count
        if n == 0 { return "這組還沒有可以分析的球。" }
        let replaced = picks.filter { $0.reasons.contains { $0.text == replacedText } }.count
        let extra = replaced > 0 ? "，其中 \(replaced) 球是你換的" : ""
        let fewer = usableCount < maxPick ? "這組只有 \(usableCount) 球可分析，全部列出。" : ""
        switch mode {
        case .recommend: return "\(fewer)系統挑的 \(n) 球代表球\(extra)。這是刻意挑選的樣本，只用來比較；平均和分布請看整組統計。"
        case .random: return "\(fewer)從 \(usableCount) 球中隨機抽 \(n) 球\(extra)。可以重抽，也可以替換任何一球。"
        case .manual: return "\(fewer)你自己選的 \(n) 球。這是刻意挑選的樣本，只用來比較；平均和分布請看整組統計。"
        }
    }

    /// 一球的重點數字
    static func numbers(_ b: Ball) -> [String] {
        var out: [String] = []
        if let r = b.ratio { out.append("節奏 \(f1(r)) : 1") }
        if let s = b.clubSpeed { out.append("\(b.speedMeasured ? "桿速" : "估計桿速") \(f0(s)) mph") }
        if let c = b.carry { out.append("Carry \(f0(c)) 碼") }
        if let d = b.launchH { out.append("出球 \(f1(abs(d)))° \(d < 0 ? "L" : d > 0 ? "R" : "")".trimmingCharacters(in: .whitespaces)) }
        return out
    }

    // MARK: 選擇保留：同一組會記得上次的選法，直到更改或重新開始

    struct Saved: Codable, Equatable {
        var mode: Mode
        var picks: [Pick]
    }

    private static func key(day: Date, club: String) -> String {
        let c = Calendar.current.dateComponents([.year, .month, .day], from: day)
        return String(format: "fiveBall.%04d-%02d-%02d|", c.year ?? 0, c.month ?? 0, c.day ?? 0) + club
    }

    static func load(day: Date, club: String, defaults: UserDefaults = .standard) -> Saved? {
        guard let data = defaults.data(forKey: key(day: day, club: club)) else { return nil }
        return try? JSONDecoder().decode(Saved.self, from: data)
    }

    /// 存不進去只是下次要重選，不影響練習紀錄
    static func save(_ value: Saved?, day: Date, club: String, defaults: UserDefaults = .standard) {
        let k = key(day: day, club: club)
        if let value, let data = try? JSONEncoder().encode(value) {
            defaults.set(data, forKey: k)
        } else {
            defaults.removeObject(forKey: k)
        }
    }
}
