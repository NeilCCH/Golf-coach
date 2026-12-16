import Foundation

enum Handedness: String, Codable, CaseIterable, Identifiable {
    case right, left
    var id: String { rawValue }
    var label: String { self == .right ? "右手" : "左手" }
}

enum CameraAngle: String, Codable, CaseIterable, Identifiable {
    case downTheLine, faceOn
    var id: String { rawValue }
    var label: String { self == .downTheLine ? "後方（沿目標線）" : "正面" }
}

enum VideoSource: String, Codable {
    case camera, library
    var label: String { self == .camera ? "App 內錄影" : "相簿匯入" }
}

/// 影片播放速度與真實時間的關係。相簿裡已經「變慢」輸出的慢動作影片，
/// 影片時間比真實時間長，必須換算才能得到正確的節奏秒數。
enum PlaybackSpeed: String, Codable, CaseIterable, Identifiable {
    case realTime, slow4x, slow8x
    var id: String { rawValue }
    var label: String {
        switch self {
        case .realTime: return "1 倍速（正常）"
        case .slow4x: return "已放慢 4 倍"
        case .slow8x: return "已放慢 8 倍"
        }
    }
    /// 真實秒數 = 影片秒數 × timeScale
    var timeScale: Double {
        switch self {
        case .realTime: return 1
        case .slow4x: return 0.25
        case .slow8x: return 0.125
        }
    }
}

struct ShotSetup: Codable, Equatable {
    var club: String = "7 號鐵"
    var handedness: Handedness = .right
    var cameraAngle: CameraAngle = .downTheLine
    var goal: String = "出球方向"

    static let clubs = [
        "1 號木", "3 號木", "4 號木", "5 號木", "7 號木", "9 號木",
        "2 號小雞腿", "3 號小雞腿", "4 號小雞腿", "5 號小雞腿", "6 號小雞腿",
        "3 號鐵", "4 號鐵", "5 號鐵", "6 號鐵", "7 號鐵", "8 號鐵", "9 號鐵", "P 桿", "A 桿", "S 桿", "L 桿",
    ]

    /// 選單選項；舊紀錄的球桿名稱（例如「混血桿」）不在清單裡時也保留
    static func clubOptions(_ current: String) -> [String] {
        clubs.contains(current) ? clubs : [current] + clubs
    }
    static let goals = ["出球方向", "擊球距離", "揮桿節奏", "姿勢穩定", "自由練習"]

    /// 依球桿分組，照球袋順序（1 號木在前）；清單外的舊名稱放最後。組內保持原本順序（新的在前）。
    static func groupedByClub<T>(_ items: [T], club: (T) -> String) -> [ClubGroup<T>] {
        var groups: [ClubGroup<T>] = []
        for item in items {
            let c = club(item)
            if let i = groups.firstIndex(where: { $0.club == c }) {
                groups[i].items.append(item)
            } else {
                groups.append(ClubGroup(club: c, items: [item]))
            }
        }
        let order = { (c: String) in clubs.firstIndex(of: c) ?? clubs.count }
        return groups.enumerated()
            .sorted { (order($0.element.club), $0.offset) < (order($1.element.club), $1.offset) }
            .map(\.element)
    }
}

struct ClubGroup<T> {
    let club: String
    var items: [T]
}

/// 影片對應到的模擬器那一球：所有模擬器欄位直接複製一份，場次刪掉也不會遺失。
/// 可以從模擬器場次挑選，也可以手動輸入。
struct SimLink: Codable, Equatable {
    var sessionID: UUID?
    var simShotID: UUID?
    var values: [SimField: Double] = [:]
    var shotType: String?

    var clubSpeed: Double? { values[.clubSpeed] }
    var ballSpeed: Double? { values[.ballSpeed] }
    var carry: Double? { values[.carry] }

    init(sessionID: UUID? = nil, simShotID: UUID? = nil, values: [SimField: Double] = [:], shotType: String? = nil) {
        self.sessionID = sessionID
        self.simShotID = simShotID
        self.values = values
        self.shotType = shotType
    }

    init(clubSpeed: Double?, ballSpeed: Double? = nil, carry: Double? = nil) {
        self.init()
        values[.clubSpeed] = clubSpeed
        values[.ballSpeed] = ballSpeed
        values[.carry] = carry
    }

    /// 從模擬器的一球複製
    init(shot: SimShot, sessionID: UUID?) {
        self.init(sessionID: sessionID, simShotID: shot.id, values: shot.values, shotType: shot.shotType)
    }

    /// 轉成 SimShot，方便編輯與計算衍生欄位
    var asShot: SimShot {
        var s = SimShot()
        s.values = values
        s.shotType = shotType
        return s
    }

    /// 給 AI 教練的這一球模擬器數據
    var coachLines: [String] {
        let full = asShot.derived
        var parts = SimField.allCases.compactMap { f in full[f].map { "\(f.label) \(f.format($0))" } }
        if let shotType { parts.append("球路 \(shotType)") }
        guard !parts.isEmpty else { return [] }
        return ["這一球的模擬器實測：" + parts.joined(separator: "；") + "（左右方向：L＝左、R＝右）"]
    }
}

/// 自填設備數據：其他設備量到的上桿／下桿秒數
struct DeviceTempo: Codable, Equatable {
    var backswing: Double
    var downswing: Double
    var isValid: Bool { backswing > 0 && downswing > 0 }
}

struct ShotRecord: Codable, Identifiable, Equatable {
    var id = UUID()
    var createdAt = Date()
    var videoFileName: String
    var source: VideoSource
    var setup: ShotSetup
    var playbackSpeed: PlaybackSpeed = .realTime
    var recordedFrameRate: Double?
    var metrics: SwingMetrics?
    /// 這支影片對應的模擬器實測數據，用來校正桿頭速度估計
    var simLink: SimLink?
    /// 自填設備數據：手錶或感測器量到的節奏（真實秒數）
    var deviceTempo: DeviceTempo?
    /// 球友確認過球桿沒記錯（不再提醒「看起來像木桿／鐵桿」）
    var clubChecked: Bool?
    var coach: CoachFeedback?
    var coachedAt: Date?
}
