import Foundation

/// 兩球並排：時間一律用「真實秒數、相對於對齊點」表示；已放慢的影片換算後才能和一般影片同步。
/// 邏輯與網頁版 web/src/practice/compare.ts 相同。
enum ShotCompare {
    enum AlignPoint: String, CaseIterable, Identifiable {
        case address, top, impact, manual
        var id: String { rawValue }
        var label: String {
            switch self {
            case .address: return "準備"
            case .top: return "上桿頂點"
            case .impact: return "擊球"
            case .manual: return "手動"
            }
        }
    }

    /// 一邊影片的時間設定
    struct Side: Equatable {
        /// 對齊點在影片裡的時間（影片秒數）
        var anchor: Double
        /// 影片長度（影片秒數）
        var duration: Double
        /// 真實秒數 = 影片秒數 × scale
        var scale: Double
    }

    struct Range: Equatable {
        var min: Double
        var max: Double
    }

    /// 對齊點在這支影片的時間；沒有分析出這個階段就是 nil
    static func anchor(_ shot: ShotRecord, _ point: AlignPoint) -> Double? {
        guard let p = shot.metrics?.phases else { return nil }
        switch point {
        case .address: return p.address
        case .top: return p.top
        case .impact: return p.impact
        case .manual: return nil
        }
    }

    /// 兩支影片都有的對齊點才能選；手動永遠可以
    static func availablePoints(_ a: ShotRecord, _ b: ShotRecord) -> [AlignPoint] {
        AlignPoint.allCases.filter { $0 == .manual || (anchor(a, $0) != nil && anchor(b, $0) != nil) }
    }

    /// 預設對齊點：先找擊球，再找上桿頂點、準備，都沒有就手動
    static func defaultPoint(_ a: ShotRecord, _ b: ShotRecord) -> AlignPoint {
        let ok = availablePoints(a, b)
        for p in [AlignPoint.impact, .top, .address] where ok.contains(p) { return p }
        return .manual
    }

    static func scale(_ shot: ShotRecord) -> Double { shot.playbackSpeed.timeScale }

    /// 對齊時間 t（真實秒，負值＝對齊點之前）在這支影片的位置
    static func videoTime(_ side: Side, _ t: Double) -> Double { side.anchor + t / side.scale }

    /// 影片目前時間換回對齊時間
    static func alignedTime(_ side: Side, _ videoT: Double) -> Double { (videoT - side.anchor) * side.scale }

    /// 兩支影片都還有畫面的對齊時間範圍
    static func syncRange(_ a: Side, _ b: Side) -> Range {
        let lo = Swift.max(-a.anchor * a.scale, -b.anchor * b.scale)
        let hi = Swift.min((a.duration - a.anchor) * a.scale, (b.duration - b.anchor) * b.scale)
        return Range(min: lo, max: Swift.max(lo, hi))
    }

    static func clamp(_ t: Double, _ r: Range) -> Double { Swift.min(r.max, Swift.max(r.min, t)) }

    /// 用真實速度播放時，每支影片的播放倍率
    static func playbackRate(_ realRate: Double, _ side: Side) -> Float {
        Float(Swift.min(16, Swift.max(0.0625, realRate / side.scale)))
    }

    /// 逐格一步的真實秒數：取兩支影片裡比較細的那一支
    static func frameStep(_ a: ShotRecord, _ b: ShotRecord) -> Double {
        func one(_ s: ShotRecord) -> Double { scale(s) / (s.recordedFrameRate ?? 30) }
        return Swift.min(one(a), one(b))
    }

    /// 「擊球前 0.32 秒」「擊球」「擊球後 0.10 秒」
    static func timeLabel(_ t: Double, _ point: AlignPoint) -> String {
        let name = point == .manual ? "對齊點" : point.label
        if abs(t) < 0.005 { return name }
        return "\(name)\(t < 0 ? "前" : "後") \(String(format: "%.2f", abs(t))) 秒"
    }

    private static func dayText(_ d: Date) -> String {
        let c = Calendar.current.dateComponents([.year, .month, .day], from: d)
        return String(format: "%04d-%02d-%02d", c.year ?? 0, c.month ?? 0, c.day ?? 0)
    }

    /// 兩球條件不同的地方；比較時要留意
    static func conditionDiffs(_ a: ShotRecord, _ b: ShotRecord) -> [String] {
        var out: [String] = []
        func pair(_ label: String, _ x: String, _ y: String) {
            if x != y { out.append("\(label)：A \(x)、B \(y)") }
        }
        pair("日期", dayText(a.createdAt), dayText(b.createdAt))
        pair("球桿", a.setup.club, b.setup.club)
        pair("機位", a.setup.cameraAngle.label, b.setup.cameraAngle.label)
        pair("練習目標", a.setup.goal.isEmpty ? "未填" : a.setup.goal, b.setup.goal.isEmpty ? "未填" : b.setup.goal)
        pair("影片速度", a.playbackSpeed.label, b.playbackSpeed.label)
        pair("來源", a.source.label, b.source.label)
        func fps(_ s: ShotRecord) -> String { s.recordedFrameRate.map { "\(Int($0.rounded())) fps" } ?? "未知 fps" }
        pair("錄影格數", fps(a), fps(b))
        return out
    }

    struct SideData {
        var ball: FiveBall.Ball
        var tempo: TempoCorrection.Effective?
        var shot: ShotRecord { ball.shot }
    }

    struct Row: Equatable, Identifiable {
        var label: String
        var a: String
        var b: String
        /// B 和 A 的差；沒有兩邊都有的數字就是 nil
        var diff: String?
        var id: String { label }
    }

    private static func signed(_ v: Double, _ digits: Int, _ unit: String) -> String {
        let text = String(format: "%.\(digits)f", v)
        let r = Double(text) ?? v
        if r == 0 { return "相同" }
        return (r > 0 ? "+" : "") + String(format: "%.\(digits)f", r) + unit
    }

    private static func direction(_ v: Double) -> String {
        let side = v < 0 ? "L" : v > 0 ? "R" : ""
        return "\(String(format: "%.1f", abs(v)))° \(side)".trimmingCharacters(in: .whitespaces)
    }

    /// 數據對照表：每一列都標出 B 比 A 多多少
    static func rows(_ a: SideData, _ b: SideData) -> [Row] {
        var rows: [Row] = []
        func num(_ label: String, _ x: Double?, _ y: Double?, _ digits: Int, _ unit: String, _ fmt: ((Double) -> String)? = nil) {
            if x == nil && y == nil { return }
            func show(_ v: Double?) -> String {
                guard let v else { return "—" }
                if let fmt { return fmt(v) }
                return String(format: "%.\(digits)f", v) + unit
            }
            var diff: String?
            if let x, let y { diff = signed(y - x, digits, unit) }
            rows.append(Row(label: label, a: show(x), b: show(y), diff: diff))
        }
        num("上桿", a.tempo?.backswing, b.tempo?.backswing, 2, " 秒")
        num("下桿", a.tempo?.downswing, b.tempo?.downswing, 2, " 秒")
        num("節奏", a.ball.ratio, b.ball.ratio, 1, "") { String(format: "%.1f : 1", $0) }
        let measured = a.ball.speedMeasured && b.ball.speedMeasured
        num(measured ? "桿頭速度" : "桿頭速度（含影片估計）", a.ball.clubSpeed, b.ball.clubSpeed, 0, " mph")
        num("球速", a.shot.simLink?.ballSpeed, b.shot.simLink?.ballSpeed, 1, " mph")
        num("Carry", a.ball.carry, b.ball.carry, 0, " 碼")
        num("出球方向", a.ball.launchH, b.ball.launchH, 1, "°", direction)
        num("旋轉軸", a.shot.simLink?.values[.spinAxis], b.shot.simLink?.values[.spinAxis], 1, "°", direction)
        func flight(_ s: ShotRecord) -> String? {
            if let t = s.simLink?.shotType { return t }
            return SimDiagnose.classifyBallFlight(launchH: s.simLink?.values[.launchH], spinAxis: s.simLink?.values[.spinAxis], handedness: s.setup.handedness)
        }
        let fa = flight(a.shot)
        let fb = flight(b.shot)
        if fa != nil || fb != nil { rows.append(Row(label: "球路", a: fa ?? "—", b: fb ?? "—", diff: nil)) }
        return rows
    }
}
