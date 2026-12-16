import Foundation

/// 模擬器數據欄位。單位：速度 mph、距離碼、高度英尺、角度度、轉速 rpm。
/// 左右方向一律「右為正、左為負」（以球友面向目標時的左右）。
enum SimField: String, Codable, CaseIterable, Identifiable, CodingKeyRepresentable {
    case clubSpeed, ballSpeed, smash, aoa, launchV, launchH, spinLoft, spin, spinAxis
    case clubPath, faceAngle, dynamicLoft, height, flightTime, carry, roll, total, lateral

    var id: String { rawValue }

    var label: String {
        switch self {
        case .clubSpeed: return "桿頭速度 Club Speed"
        case .ballSpeed: return "球速 Ball Speed"
        case .smash: return "擊球效率 Smash"
        case .aoa: return "入射角 AOA"
        case .launchV: return "起飛角 Launch V"
        case .launchH: return "出球方向 Launch H"
        case .spinLoft: return "後旋夾角 Spin Loft"
        case .spin: return "後旋 Spin"
        case .spinAxis: return "旋轉軸 Spin Axis"
        case .clubPath: return "桿頭路徑 Club Path"
        case .faceAngle: return "桿面角 Face Angle"
        case .dynamicLoft: return "動態桿面角 Dynamic Loft"
        case .height: return "最高點 Height"
        case .flightTime: return "飛行時間 Flight Time"
        case .carry: return "飛行距離 Carry"
        case .roll: return "滾動 Roll"
        case .total: return "總距離 Total"
        case .lateral: return "左右偏差 Lateral"
        }
    }

    /// 中文短名
    var shortLabel: String { String(label.split(separator: " ").first ?? "") }

    var unit: String {
        switch self {
        case .clubSpeed, .ballSpeed: return "mph"
        case .smash: return ""
        case .spin: return "rpm"
        case .height: return "ft"
        case .flightTime: return "秒"
        case .carry, .roll, .total, .lateral: return "碼"
        default: return "°"
        }
    }

    var directional: Bool { [.launchH, .spinAxis, .clubPath, .faceAngle, .lateral].contains(self) }
    /// 可能是負數、但沒有左右方向的欄位（數字鍵盤沒有負號，要另外給切換鈕）
    var signed: Bool { [.aoa, .roll].contains(self) }

    var digits: Int {
        switch self {
        case .smash: return 2
        case .spin: return 0
        default: return 1
        }
    }

    /// 方向數字轉文字：-4.8 → 「4.8° L」
    func format(_ value: Double?) -> String {
        guard let value else { return "—" }
        let unitText = unit == "°" ? "°" : (unit.isEmpty ? "" : " \(unit)")
        if directional {
            if abs(value) < 0.05 { return "0\(unitText)" }
            return String(format: "%.\(digits)f", abs(value)) + unitText + (value < 0 ? " L" : " R")
        }
        return String(format: "%.\(digits)f", value) + unitText
    }
}

/// 一球的模擬器數據
struct SimShot: Codable, Identifiable, Equatable {
    var id = UUID()
    /// 不列入統計（誤擊、空揮、重複紀錄）
    var excluded = false
    var values: [SimField: Double] = [:]
    var shotType: String?

    subscript(_ key: SimField) -> Double? {
        get { values[key] }
        set { values[key] = newValue }
    }

    var hasData: Bool { !values.isEmpty }

    /// 補上可以推算的欄位：Smash＝球速÷桿速、Total＝Carry＋Roll
    var derived: SimShot {
        var s = self
        if s[.smash] == nil, let ball = s[.ballSpeed], let club = s[.clubSpeed], club > 0 {
            s[.smash] = (ball / club * 100).rounded() / 100
        }
        if s[.total] == nil, let carry = s[.carry], let roll = s[.roll] { s[.total] = carry + roll }
        return s
    }
}

/// 揮桿節奏（秒），可手動輸入或從揮桿影片帶入
struct Tempo: Codable, Equatable {
    var backswing: Double
    var downswing: Double
    var fromVideo = false

    var isValid: Bool { backswing > 0 && downswing > 0 }
    var ratio: Double { backswing / downswing }
}

struct SimCoachFeedback: Codable, Equatable {
    struct Diagnosis: Codable, Equatable { var title: String; var evidence: [String]; var confidence: String }
    struct Action: Codable, Equatable { var priority: Int; var title: String; var how: String; var retest: String }
    struct Equipment: Codable, Equatable { var advice: String; var reason: String; var when: String }

    var summary: String
    var diagnoses: [Diagnosis]
    var actions: [Action]
    var equipment: [Equipment]
    var avoid: [String]
    var dataGaps: [String]

    enum CodingKeys: String, CodingKey {
        case summary, diagnoses, actions, equipment, avoid
        case dataGaps = "data_gaps"
    }
}

struct SimSession: Codable, Identifiable, Equatable {
    var id = UUID()
    var createdAt = Date()
    var club: String
    var handedness: Handedness
    /// 模擬器品牌或場地
    var device = ""
    var note = ""
    var shots: [SimShot] = []
    var tempo: Tempo?
    /// 建立場次當下的球具配置快照
    var equipment: BagClub?
    var coach: SimCoachFeedback?
    var coachedAt: Date?

    var validTempo: Tempo? { tempo?.isValid == true ? tempo : nil }

    /// 有效（未排除）且有數字的球，已補上推算欄位
    var activeShots: [SimShot] { shots.filter { !$0.excluded && $0.hasData }.map(\.derived) }
}

enum SimMath {
    static func isDriver(_ club: String) -> Bool {
        club.contains("1 號木") || club.range(of: "driver", options: .caseInsensitive) != nil
    }

    static func numbers(_ shots: [SimShot], _ key: SimField) -> [Double] {
        shots.compactMap { $0[key] }.filter(\.isFinite)
    }

    static func average(_ shots: [SimShot], _ key: SimField) -> Double? {
        let v = numbers(shots, key)
        return v.isEmpty ? nil : v.reduce(0, +) / Double(v.count)
    }

    static func spread(_ shots: [SimShot], _ key: SimField) -> Double? {
        let v = numbers(shots, key)
        guard v.count >= 2, let lo = v.min(), let hi = v.max() else { return nil }
        return hi - lo
    }

    static func standardDeviation(_ values: [Double]) -> Double? {
        guard values.count >= 2 else { return nil }
        let mean = values.reduce(0, +) / Double(values.count)
        return (values.reduce(0) { $0 + ($1 - mean) * ($1 - mean) } / Double(values.count - 1)).squareRoot()
    }
}

/// 模擬器場次存在 Documents/simSessions.json
@MainActor
final class SimStore: ObservableObject {
    @Published private(set) var sessions: [SimSession] = []
    private let file: URL

    init(directory: URL? = nil) {
        let dir = directory ?? FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        file = dir.appendingPathComponent("simSessions.json")
        if let data = try? Data(contentsOf: file) {
            let decoder = JSONDecoder()
            sessions = (try? decoder.decode([SimSession].self, from: data)) ?? []
        }
    }

    func session(id: UUID) -> SimSession? { sessions.first { $0.id == id } }

    func save(_ session: SimSession) {
        if let i = sessions.firstIndex(where: { $0.id == session.id }) {
            sessions[i] = session
        } else {
            sessions.insert(session, at: 0)
        }
        persist()
    }

    func delete(_ id: UUID) {
        sessions.removeAll { $0.id == id }
        persist()
    }

    private func persist() {
        if let data = try? JSONEncoder().encode(sessions) {
            try? data.write(to: file, options: .atomic)
        }
    }
}
