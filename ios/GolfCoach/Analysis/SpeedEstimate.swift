import Foundation

/// 用影片量到的手速，配合球友自己的模擬器實測數據，估計桿頭速度、球速和飛行距離。
///
/// 1. 手速（軀幹長度／秒）× 球桿長度係數 ≈ 正比於桿頭速度。
/// 2. 比例 k 用「同一球有影片又有模擬器數據」的配對求出（同機位，至少 minPoints 球）。
/// 3. 距離＝估計桿速 × 這支桿的 carry／桿速比（優先用球友自己的模擬器數據）。
/// 邏輯與網頁版 web/src/speed/estimate.ts 相同。
enum SpeedEstimator {
    static let minPoints = 5

    /// 還沒校正時的一般比例（桿速 mph ÷（手速 × 長度係數））。
    /// 一號木桿頭速度約為雙手最高速度的 4.5 倍；2D 影片只量得到平面上的分量，
    /// 後方機位約量到 6 成、正面機位約 8 成半。軀幹長約 50 公分。
    static func genericK(_ angle: CameraAngle) -> Double { angle == .downTheLine ? 8.4 : 5.9 }

    /// 標準球桿長度（吋）
    private static let clubLengths: [(String, Double)] = [
        ("1 號木", 45.75), ("3 號木", 43), ("4 號木", 42.5), ("5 號木", 42), ("7 號木", 41.5), ("9 號木", 41),
        ("2 號小雞腿", 41), ("3 號小雞腿", 40.5), ("4 號小雞腿", 40), ("5 號小雞腿", 39.5), ("6 號小雞腿", 39),
        ("木", 42.5), ("小雞腿", 40.5), ("混血", 40.5),
        ("3 號鐵", 39.25), ("4 號鐵", 38.75), ("5 號鐵", 38.25), ("6 號鐵", 37.75), ("7 號鐵", 37.25),
        ("8 號鐵", 36.75), ("9 號鐵", 36.25), ("P 桿", 35.75), ("A 桿", 35.5), ("S 桿", 35.25), ("L 桿", 35),
    ]
    /// 手臂長約 25 吋：轉動半徑 ≈ 手臂＋球桿
    private static let arm = 25.0

    /// 一般業餘球友的 carry／桿速（碼／mph）與擊球效率
    private static let generic: [(String, Double, Double)] = [
        ("1 號木", 2.3, 1.45), ("3 號木", 2.15, 1.43), ("4 號木", 2.15, 1.43), ("5 號木", 2.1, 1.42),
        ("7 號木", 2.1, 1.42), ("9 號木", 2.1, 1.42), ("木", 2.1, 1.42), ("小雞腿", 2.0, 1.4), ("混血", 2.0, 1.4),
        ("3 號鐵", 1.97, 1.38), ("4 號鐵", 1.95, 1.37), ("5 號鐵", 1.92, 1.36), ("6 號鐵", 1.89, 1.35), ("7 號鐵", 1.85, 1.33),
        ("8 號鐵", 1.8, 1.31), ("9 號鐵", 1.72, 1.29), ("P 桿", 1.65, 1.26), ("A 桿", 1.55, 1.23),
        ("S 桿", 1.45, 1.2), ("L 桿", 1.3, 1.15),
    ]

    static func clubLength(_ club: String) -> Double {
        if club.range(of: "driver", options: .caseInsensitive) != nil { return 45.75 }
        return clubLengths.first { club.contains($0.0) }?.1 ?? 37.25
    }

    /// 換算到 1 號木的長度係數
    static func lengthFactor(_ club: String) -> Double {
        (arm + clubLength(club)) / (arm + 45.75)
    }

    private static func genericRatios(_ club: String) -> (carryPerMph: Double, smash: Double) {
        let isDriver = club.range(of: "driver", options: .caseInsensitive) != nil
        let g = generic.first { club.contains($0.0) || (isDriver && $0.0 == "1 號木") } ?? generic.first { $0.0 == "7 號鐵" }!
        return (g.1, g.2)
    }

    struct CalibrationPoint: Equatable {
        var shotID: UUID
        var club: String
        var cameraAngle: CameraAngle
        /// 手速 × 長度係數
        var feature: Double
        var clubSpeed: Double
    }

    static func calibrationPoints(_ videos: [ShotRecord]) -> [CalibrationPoint] {
        videos.compactMap { s in
            guard let hand = s.metrics?.handSpeed, let speed = s.simLink?.clubSpeed, hand > 0, speed > 0 else { return nil }
            return CalibrationPoint(shotID: s.id, club: s.setup.club, cameraAngle: s.setup.cameraAngle,
                                    feature: hand * lengthFactor(s.setup.club), clubSpeed: speed)
        }
    }

    struct Model: Equatable {
        var k: Double
        var n: Int
        /// 約 85% 把握的誤差（mph）
        var errorMph: Double
    }

    /// 比例取中位數，誤差用殘差 RMS × 1.5，至少 ±2 mph
    static func fit(_ points: [CalibrationPoint]) -> Model? {
        guard points.count >= minPoints else { return nil }
        let k = median(points.map { $0.clubSpeed / $0.feature })
        let rms = (points.map { pow($0.clubSpeed - k * $0.feature, 2) }.reduce(0, +) / Double(points.count)).squareRoot()
        return Model(k: k, n: points.count, errorMph: max(2, rms * 1.5))
    }

    struct Range: Equatable {
        var value: Double
        var lo: Double
        var hi: Double
    }

    struct Estimate: Equatable {
        var handSpeed: Double
        var cameraAngle: CameraAngle
        /// 這個機位已有的校正球數（不含這一球）
        var calibrated: Int
        var needed = SpeedEstimator.minPoints
        var clubSpeed: Range?
        var ballSpeed: Range?
        var carry: Range?
        /// 距離換算是否用個人數據、用了幾球
        var personalBasis: Bool?
        var basisCount = 0
        /// 下桿取樣太少，手速不準
        var lowFrameRate: Bool
        /// true＝用你的配對數據校正過；false＝一般比例粗估
        var calibratedModel = false
    }

    /// 這支桿個人的 carry／桿速比與擊球效率（模擬器紀錄＋影片對應數據）
    private static func personalRatios(club: String, sims: [SimSession], videos: [ShotRecord], exclude: UUID) -> (carry: [Double], smash: [Double]) {
        var carry: [Double] = [], smash: [Double] = []
        var seen = Set<UUID>()
        for session in sims where session.club == club {
            for s in session.activeShots {
                seen.insert(s.id)
                if let c = s[.clubSpeed], c > 0, let d = s[.carry] { carry.append(d / c) }
                if let sm = s[.smash] { smash.append(sm) }
            }
        }
        for v in videos where v.id != exclude && v.setup.club == club {
            guard let l = v.simLink, let c = l.clubSpeed, c > 0 else { continue }
            if let id = l.simShotID, seen.contains(id) { continue }
            if let d = l.carry { carry.append(d / c) }
            if let b = l.ballSpeed { smash.append(b / c) }
        }
        return (carry, smash)
    }

    static func estimate(for shot: ShotRecord, videos: [ShotRecord], sims: [SimSession]) -> Estimate? {
        guard let hand = shot.metrics?.handSpeed else { return nil }
        let angle = shot.setup.cameraAngle
        // 不拿這一球自己校正，有實測時才看得出估得準不準
        let points = calibrationPoints(videos).filter { $0.cameraAngle == angle && $0.shotID != shot.id }
        var e = Estimate(handSpeed: hand, cameraAngle: angle, calibrated: points.count,
                         lowFrameRate: (shot.metrics?.downswingFrames ?? 0) < 8)
        // 還沒校正：用一般比例粗估，範圍放寬到 ±20%
        let model = fit(points)
        let k = model?.k ?? genericK(angle)
        let v = k * hand * lengthFactor(shot.setup.club)
        e.calibratedModel = model != nil
        let err = (model?.errorMph ?? v * 0.2) * (e.lowFrameRate ? 1.5 : 1)
        e.clubSpeed = Range(value: v, lo: v - err, hi: v + err)

        let mine = personalRatios(club: shot.setup.club, sims: sims, videos: videos, exclude: shot.id)
        let g = genericRatios(shot.setup.club)
        let personal = mine.carry.count >= 3
        let carryRatios = personal ? mine.carry : [g.carryPerMph * 0.94, g.carryPerMph, g.carryPerMph * 1.06]
        let smashes = mine.smash.count >= 3 ? mine.smash : [g.smash * 0.96, g.smash, g.smash * 1.02]
        e.personalBasis = personal
        e.basisCount = mine.carry.count
        e.ballSpeed = Range(value: v * median(smashes), lo: (v - err) * percentile(smashes, 0.2), hi: (v + err) * percentile(smashes, 0.8))
        e.carry = Range(value: v * median(carryRatios), lo: (v - err) * percentile(carryRatios, 0.2), hi: (v + err) * percentile(carryRatios, 0.8))
        return e
    }

    /// 同一支球桿、有桿速數據的模擬器場次（新的在前）
    static func linkableSessions(club: String, sims: [SimSession]) -> [SimSession] {
        sims.filter { $0.club == club && $0.activeShots.contains { $0[.clubSpeed] != nil } }
            .sorted { $0.createdAt > $1.createdAt }
    }

    private static func median(_ values: [Double]) -> Double {
        let s = values.sorted()
        guard !s.isEmpty else { return 0 }
        return s.count % 2 == 1 ? s[s.count / 2] : (s[s.count / 2 - 1] + s[s.count / 2]) / 2
    }

    /// 線性內插的百分位數
    private static func percentile(_ values: [Double], _ p: Double) -> Double {
        let s = values.sorted()
        guard !s.isEmpty else { return 0 }
        let pos = p * Double(s.count - 1)
        let i = Int(pos)
        return i + 1 < s.count ? s[i] + (s[i + 1] - s[i]) * (pos - Double(i)) : s[i]
    }
}
