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
        case .realTime: return "正常速度"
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

    static let clubs = ["1 號木", "3 號木", "混血桿", "4 號鐵", "5 號鐵", "6 號鐵", "7 號鐵", "8 號鐵", "9 號鐵", "P 桿", "A 桿", "S 桿", "L 桿"]
    static let goals = ["出球方向", "擊球距離", "揮桿節奏", "姿勢穩定", "自由練習"]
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
    var coach: CoachFeedback?
    var coachedAt: Date?
}
