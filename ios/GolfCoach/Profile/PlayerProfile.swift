import Foundation

/// 球友自己才知道的事（第一層）。可以量的特性由 App 從數據計算，不在這裡問。
struct PlayerProfile: Codable, Equatable {
    var handedness: Handedness = .right
    var scoreRange = ""
    var yearsPlaying = ""
    var misses: [Miss] = []
    var driverCarry = ""
    var goals: [String] = []
    var limitations: [String] = []
    var limitationNote = ""
    var venues: [String] = []
    var practicePerWeek = ""
    var updatedAt: Date?

    enum Miss: String, Codable, CaseIterable, Identifiable {
        case slice, hook, pull, push, thin, fat, high, low
        var id: String { rawValue }
        var label: String {
            switch self {
            case .slice: return "右曲（Slice／Fade）"
            case .hook: return "左曲（Hook／Draw）"
            case .pull: return "起球偏左（拉）"
            case .push: return "起球偏右（推）"
            case .thin: return "打薄"
            case .fat: return "打厚（挖地）"
            case .high: return "彈道太高"
            case .low: return "彈道太低"
            }
        }
    }

    static let scoreOptions = ["還沒下過場", "110 以上", "100–110", "90–100", "80–90", "80 以下"]
    static let yearsOptions = ["未滿 1 年", "1–3 年", "3–5 年", "5–10 年", "10 年以上"]
    static let carryOptions = ["不確定", "180 碼以下", "180–200 碼", "200–220 碼", "220–240 碼", "240–260 碼", "260 碼以上"]
    static let goalOptions = ["打更遠", "方向更穩", "擊球更扎實", "降低桿數", "短桿與推桿", "找適合的球具"]
    static let limitationOptions = ["腰背", "肩膀", "手肘／手腕", "膝蓋", "柔軟度較差"]
    static let venueOptions = ["練習場", "室內模擬器", "球場"]
    static let frequencyOptions = ["每週不到 1 次", "每週 1–2 次", "每週 3 次以上"]

    var isFilled: Bool { updatedAt != nil }

    /// 給 AI 的球友自述
    var lines: [String] {
        guard isFilled else { return ["（未填寫球友檔案）"] }
        let limits = (limitations + [limitationNote]).filter { !$0.isEmpty }
        return [
            scoreRange.isEmpty ? "" : "平均桿數：\(scoreRange)",
            yearsPlaying.isEmpty ? "" : "球齡：\(yearsPlaying)",
            misses.isEmpty ? "" : "自認常見失誤：\(misses.map(\.label).joined(separator: "、"))",
            driverCarry.isEmpty ? "" : "自估一號木飛行距離：\(driverCarry)",
            goals.isEmpty ? "" : "練習目標：\(goals.joined(separator: "、"))",
            limits.isEmpty ? "" : "身體限制：\(limits.joined(separator: "、"))（建議的練習要避開會加重負擔的動作）",
            venues.isEmpty ? "" : "常練習的地方：\(venues.joined(separator: "、"))",
            practicePerWeek.isEmpty ? "" : "練習頻率：\(practicePerWeek)",
        ].filter { !$0.isEmpty }
    }
}

@MainActor
final class ProfileStore: ObservableObject {
    @Published var profile: PlayerProfile? {
        didSet { persist() }
    }
    private static let key = "playerProfile"

    /// 頭像（縮小後的 JPEG），存成 App 裡的檔案，只留在這支手機，不會送給 AI。
    @Published private(set) var avatar: Data?

    private static var avatarURL: URL {
        let dir = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        return dir.appendingPathComponent("avatar.jpg")
    }

    init() {
        if let data = UserDefaults.standard.data(forKey: Self.key) {
            profile = try? JSONDecoder().decode(PlayerProfile.self, from: data)
        }
        avatar = try? Data(contentsOf: Self.avatarURL)
    }

    func setAvatar(_ data: Data?) {
        avatar = data
        let url = Self.avatarURL
        if let data {
            try? FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            try? data.write(to: url, options: [.atomic, .completeFileProtection])
        } else {
            try? FileManager.default.removeItem(at: url)
        }
    }

    private func persist() {
        if let profile, let data = try? JSONEncoder().encode(profile) {
            UserDefaults.standard.set(data, forKey: Self.key)
        } else {
            UserDefaults.standard.removeObject(forKey: Self.key)
        }
    }
}
