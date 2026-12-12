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
        return m.backswingSeconds != nil && m.downswingSeconds != nil && (m.analyzerVersion ?? 1) == SwingAnalyzer.version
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
        if (m.analyzerVersion ?? 1) == SwingAnalyzer.version, let o = offset(videos, excluding: shot.id) {
            let cb = b + o.backswing, cd = d + o.downswing
            if cb > 0, cd > 0 { return Effective(backswing: cb, downswing: cd, ratio: cb / cd, source: .corrected, pairs: o.n) }
        }
        return Effective(backswing: b, downswing: d, ratio: m.tempoRatio ?? b / d, source: .video)
    }

    /// 給教練用的數據：節奏換成最可信的那一組
    static func coachMetrics(_ metrics: SwingMetrics, _ tempo: Effective?) -> SwingMetrics {
        guard let tempo, tempo.source != .video else { return metrics }
        var m = metrics
        m.backswingSeconds = tempo.backswing
        m.downswingSeconds = tempo.downswing
        m.tempoRatio = tempo.ratio
        return m
    }

    static func sourceLines(_ tempo: Effective?) -> [String] {
        switch tempo?.source {
        case .device: return ["節奏數據來源：使用者自填的設備數據（比影片準，以此為準）"]
        case .corrected: return ["節奏數據來源：影片量測，已依 \(tempo!.pairs) 球自填設備數據校正"]
        default: return []
        }
    }

    private static func median(_ v: [Double]) -> Double {
        let s = v.sorted()
        return s.count % 2 == 1 ? s[s.count / 2] : (s[s.count / 2 - 1] + s[s.count / 2]) / 2
    }
}
