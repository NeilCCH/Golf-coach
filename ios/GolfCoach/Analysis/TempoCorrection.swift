import Foundation

/// 自填設備數據（手錶、感測器等量到的上桿／下桿秒數）比影片準：
/// 有自填數據的影片直接用它；累積 minPairs 球「影片＋設備」後，算出影片固定差多少，自動校正其他影片。
/// 邏輯與網頁版 web/src/analysis/tempo.ts 相同。
enum TempoCorrection {
    static let minPairs = 3

    struct Offset: Equatable {
        /// 設備 − 影片（秒），中位數
        var backswing: Double
        var downswing: Double
        var n: Int
    }

    enum Source: Equatable { case device, corrected, video }

    struct Effective: Equatable {
        var backswing: Double
        var downswing: Double
        var ratio: Double
        var source: Source
        var pairs = 0
    }

    private static func isPair(_ s: ShotRecord) -> Bool {
        guard let d = s.deviceTempo, d.isValid, let m = s.metrics else { return false }
        return m.backswingSeconds != nil && m.downswingSeconds != nil && SwingAnalyzer.hasCurrentTempo(m)
    }

    static func pairCount(_ videos: [ShotRecord]) -> Int { videos.filter(isPair).count }

    static func offset(_ videos: [ShotRecord], excluding: UUID? = nil) -> Offset? {
        let pairs = videos.filter { $0.id != excluding && isPair($0) }
        guard pairs.count >= minPairs else { return nil }
        return Offset(backswing: median(pairs.map { $0.deviceTempo!.backswing - $0.metrics!.backswingSeconds! }),
                      downswing: median(pairs.map { $0.deviceTempo!.downswing - $0.metrics!.downswingSeconds! }),
                      n: pairs.count)
    }

    /// 這一球最可信的節奏：自填設備 → 依設備校正的影片 → 影片
    static func effective(_ shot: ShotRecord, videos: [ShotRecord]) -> Effective? {
        if let d = shot.deviceTempo, d.isValid {
            return Effective(backswing: d.backswing, downswing: d.downswing, ratio: d.backswing / d.downswing, source: .device)
        }
        guard let m = shot.metrics, let b = m.backswingSeconds, let d = m.downswingSeconds else { return nil }
        if SwingAnalyzer.hasCurrentTempo(m), let o = offset(videos, excluding: shot.id) {
            let cb = b + o.backswing, cd = d + o.downswing
            if cb > 0, cd > 0 { return Effective(backswing: cb, downswing: cd, ratio: cb / cd, source: .corrected, pairs: o.n) }
        }
        return Effective(backswing: b, downswing: d, ratio: m.tempoRatio ?? b / d, source: .video)
    }

    /// 只跟影片節奏秒數有關的提醒（慢動作、節奏判斷不可靠）；有自填設備數據時就不需要
    static func isTempoIssue(_ issue: String) -> Bool {
        issue.contains("節奏秒數") || issue.contains("揮桿秒數")
    }

    /// 給教練用的數據：節奏換成最可信的那一組；有自填設備數據時，影片節奏的提醒一併拿掉
    static func coachMetrics(_ metrics: SwingMetrics, _ tempo: Effective?) -> SwingMetrics {
        guard let tempo, tempo.source != .video else { return metrics }
        var m = metrics
        m.backswingSeconds = tempo.backswing
        m.downswingSeconds = tempo.downswing
        m.tempoRatio = tempo.ratio
        if tempo.source == .device { m.issues = m.issues.filter { !isTempoIssue($0) } }
        return m
    }

    /// 差距超過這個比例就明講
    static let gapLimit = 0.15
    /// 歷史平均至少要幾支影片才給教練看
    static let minHistory = 3

    private static func gap(_ a: Double, _ b: Double) -> Double { abs(a - b) / b }

    /// 寫在「這一球」數據旁邊的節奏來源。優先序：自填設備 > 依設備校正的影片 > 本支影片原始量測。
    /// 同一球的設備數據和影片量測差很多時，明講影片偵測可能有誤。
    static func shotLines(_ shot: ShotRecord, _ tempo: Effective?) -> [String] {
        guard let tempo else { return [] }
        switch tempo.source {
        case .device:
            var lines = ["節奏來源：使用者自填的設備數據（這一球，以此為準）"]
            if let m = shot.metrics, SwingAnalyzer.hasCurrentTempo(m), let b = m.backswingSeconds, let d = m.downswingSeconds, b > 0, d > 0 {
                let videoRatio = b / d
                if gap(b, tempo.backswing) > gapLimit || gap(videoRatio, tempo.ratio) > gapLimit {
                    lines.append(String(format: "注意：這一球的設備數據和影片量測差距超過 %d%%（影片量到上桿 %.2f 秒、下桿 %.2f 秒，%.1f : 1），影片偵測可能有誤，請以設備數據為準。",
                                        Int(gapLimit * 100), b, d, videoRatio))
                }
            }
            return lines
        case .corrected:
            return ["節奏來源：本支影片量測，已依 \(tempo.pairs) 球自填設備數據校正"]
        case .video:
            return ["節奏來源：本支影片量測"]
        }
    }

    struct History: Equatable {
        var n: Int
        var backswing: Double
        var downswing: Double
        var ratio: Double { backswing / downswing }
        var cameraAngle: CameraAngle?
        /// 每支桿幾支影片，依球袋順序
        var clubs: [ClubCount]

        struct ClubCount: Equatable {
            var club: String
            var count: Int
        }

        /// 「後方（沿目標線）機位 4 支（1 號木 3、7 號木 1）」
        var summary: String {
            let angle = cameraAngle.map { "\($0.label)機位 " } ?? ""
            return "\(angle)\(n) 支（\(clubs.map { "\($0.club) \($0.count)" }.joined(separator: "、"))）"
        }
    }

    /// 能算進歷史平均的影片節奏：有自填設備數據就用設備值；
    /// 否則只收目前分析方法、沒有「慢動作／節奏不可靠」提醒的影片。舊方法算的秒數不收。
    static func historyTempo(_ shot: ShotRecord, videos: [ShotRecord]) -> Effective? {
        if let d = shot.deviceTempo, d.isValid { return effective(shot, videos: videos) }
        guard let m = shot.metrics, SwingAnalyzer.hasCurrentTempo(m),
              let b = m.backswingSeconds, let d = m.downswingSeconds, b > 0, d > 0,
              !m.issues.contains(where: isTempoIssue) else { return nil }
        return effective(shot, videos: videos)
    }

    /// 同機位的歷史影片節奏平均（不含正在看的這一支）
    static func history(_ videos: [ShotRecord], excluding: UUID? = nil, cameraAngle: CameraAngle? = nil) -> History? {
        let used = videos
            .filter { $0.id != excluding && (cameraAngle == nil || $0.setup.cameraAngle == cameraAngle) }
            .compactMap { s in historyTempo(s, videos: videos).map { (shot: s, tempo: $0) } }
        guard !used.isEmpty else { return nil }
        let n = Double(used.count)
        var counts: [String: Int] = [:]
        for u in used { counts[u.shot.setup.club, default: 0] += 1 }
        let order = { (c: String) in ShotSetup.clubs.firstIndex(of: c) ?? ShotSetup.clubs.count }
        return History(
            n: used.count,
            backswing: used.map(\.tempo.backswing).reduce(0, +) / n,
            downswing: used.map(\.tempo.downswing).reduce(0, +) / n,
            cameraAngle: cameraAngle,
            clubs: counts.map { History.ClubCount(club: $0.key, count: $0.value) }
                .sorted { (order($0.club), $0.club) < (order($1.club), $1.club) }
        )
    }

    /// 放在球友背景的「你平常的節奏」：只用來比較快慢，不是這一球的數據。
    /// 至少 minHistory 支同機位影片才給；這一球的節奏比和平常差超過 15% 時說出來。
    static func historyLines(_ shot: ShotRecord, _ tempo: Effective?, videos: [ShotRecord]) -> [String] {
        guard let h = history(videos, excluding: shot.id, cameraAngle: shot.setup.cameraAngle), h.n >= minHistory else { return [] }
        var lines = [String(format: "你平常的節奏（歷史影片平均，僅供比較快慢，不是這一球）：%@，上桿 %.2f 秒／下桿 %.2f 秒，%.1f : 1",
                            h.summary, h.backswing, h.downswing, h.ratio)]
        if let tempo, gap(tempo.ratio, h.ratio) > gapLimit {
            let lower = tempo.ratio < h.ratio
            lines.append(String(format: "這一球的節奏比 %.1f : 1，比平常的 %.1f : 1 %@超過 %d%%（%@）。",
                                tempo.ratio, h.ratio, lower ? "低" : "高", Int(gapLimit * 100), lower ? "轉換比平常急" : "上桿相對比平常慢"))
        }
        return lines
    }

    /// 用舊方法分析、節奏秒數不可靠的影片（需要重新分析）
    static func staleShots(_ videos: [ShotRecord]) -> [ShotRecord] {
        videos.filter { s in s.metrics.map { !SwingAnalyzer.hasCurrentTempo($0) } ?? false }
    }

    private static func median(_ v: [Double]) -> Double {
        let s = v.sorted()
        return s.count % 2 == 1 ? s[s.count / 2] : (s[s.count / 2 - 1] + s[s.count / 2]) / 2
    }
}
