import Foundation

enum RangeStatus: String {
    case ok, low, high, info
}

struct IdealRange: Equatable {
    var min: Double?
    var max: Double?
    /// 顯示用的理想區間文字
    var text: String
}

/// 理想區間（參考常見發射監測器的最佳化建議，數值為練習參考，非絕對）。
/// 一號木依桿頭速度推算；其他球桿目前只提供擊球效率與方向類的區間。
enum SimRanges {
    static func smashRange(_ club: String) -> (Double, Double) {
        if SimMath.isDriver(club) { return (1.45, 1.5) }
        if club.contains("木") || club.contains("小雞腿") || club.contains("混血") { return (1.42, 1.48) }
        if club.range(of: "[34] 號鐵", options: .regularExpression) != nil { return (1.36, 1.42) }
        if club.range(of: "[567] 號鐵", options: .regularExpression) != nil { return (1.33, 1.4) }
        if club.range(of: "[89] 號鐵", options: .regularExpression) != nil { return (1.28, 1.36) }
        return (1.15, 1.28) // 挖起桿
    }

    private static func round(_ n: Double, _ step: Double) -> Double { (n / step).rounded() * step }

    private static func between(_ min: Double, _ max: Double, _ digits: Int = 0, _ unit: String = "") -> IdealRange {
        IdealRange(min: min, max: max, text: String(format: "%.\(digits)f – %.\(digits)f", min, max) + unit)
    }

    static func ideal(_ key: SimField, club: String, clubSpeed: Double?) -> IdealRange? {
        let driver = SimMath.isDriver(club)
        let cs = clubSpeed.flatMap { $0 > 40 && $0 < 160 ? $0 : nil }
        let (smashMin, smashMax) = smashRange(club)

        switch key {
        case .smash: return between(smashMin, smashMax, 2)
        case .ballSpeed: return cs.map { between(round($0 * smashMin, 1), round($0 * smashMax, 1), 0, " mph") }
        case .launchH: return IdealRange(min: -2, max: 2, text: "左右 2° 內")
        case .spinAxis: return IdealRange(min: -3, max: 3, text: "左右 3° 內")
        case .lateral:
            let limit: Double = driver ? 15 : 8
            return IdealRange(min: -limit, max: limit, text: "左右 \(Int(limit)) 碼內")
        default: break
        }

        guard driver else { return nil }
        switch key {
        case .aoa: return between(2, 5, 0, "°")
        case .spinLoft: return between(10, 14, 0, "°")
        case .roll: return between(15, 30, 0, " 碼")
        default: break
        }
        guard let cs else { return nil }
        let scale = cs / 100
        switch key {
        case .launchV:
            let center = 13 + (100 - cs) * 0.1
            return between(round(center - 1, 0.5), round(center + 1, 0.5), 1, "°")
        case .spin:
            let center = 2200 + (100 - cs) * 20
            return between(round(center - 200, 50), round(center + 200, 50), 0, " rpm")
        case .height: return between(round(75 * scale, 1), round(95 * scale, 1), 0, " ft")
        case .flightTime: return between(round(5.5 * scale, 0.1), round(6.5 * scale, 0.1), 1, " 秒")
        case .carry: return between(round(2.35 * cs, 1), round(2.45 * cs, 1), 0, " 碼")
        case .total: return between(round(2.55 * cs, 1), round(2.7 * cs, 1), 0, " 碼")
        default: return nil
        }
    }

    static func status(_ value: Double?, _ range: IdealRange?) -> RangeStatus {
        guard let value, let range else { return .info }
        if let min = range.min, value < min { return .low }
        if let max = range.max, value > max { return .high }
        return .ok
    }

    /// 狀態文字；方向類欄位改說左右
    static func statusLabel(_ key: SimField, _ status: RangeStatus) -> String {
        switch status {
        case .ok: return "理想"
        case .info: return ""
        default: break
        }
        let low = status == .low
        switch key {
        case .launchH, .lateral: return low ? "偏左" : "偏右"
        case .spinAxis: return low ? "左旋偏大" : "右旋偏大"
        default: return low ? "偏低" : "偏高"
        }
    }
}
