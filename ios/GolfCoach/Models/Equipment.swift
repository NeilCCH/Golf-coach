import Foundation

/// 配重可以移動的方向
enum WeightDirection: String, Codable, CaseIterable, Identifiable {
    case back, front, heel, toe
    var id: String { rawValue }
    var label: String {
        switch self {
        case .back: return "後方（深重心、高容錯）"
        case .front: return "前方（低後旋）"
        case .heel: return "跟部（幫助桿面閉合、抗右）"
        case .toe: return "趾部（抗左）"
        }
    }
    var shortLabel: String {
        switch self {
        case .back: return "後方"
        case .front: return "前方"
        case .heel: return "跟部"
        case .toe: return "趾部"
        }
    }
}

/// 球桿「能怎麼調」：只記錄能調的方向，建議時就能轉成這支桿做得到的做法。
struct Adjustability: Codable, Equatable {
    var weights: [WeightDirection] = []
    var sleeveLoft = false
    var sleeveLie = false
}

/// AI 從網路查到的球桿原廠規格
struct ClubSpecs: Codable, Equatable {
    struct Source: Codable, Equatable, Hashable {
        var title: String
        var url: String
    }

    var model: String
    var year: String
    var lofts: [String]
    var sleeve: String
    var sleeveLoft: Bool
    var sleeveLie: Bool
    var weightSystem: String
    var weights: [WeightDirection]
    var stockShafts: [String]
    var otherSpecs: [String]
    var character: String
    var caveats: [String]
    var confidence: String
    var sources: [Source]
    var fetchedAt: Date

    var confidenceLabel: String {
        switch confidence {
        case "high": return "高"
        case "low": return "低"
        default: return "中"
        }
    }

    var adjustability: Adjustability {
        Adjustability(weights: weights, sleeveLoft: sleeveLoft, sleeveLie: sleeveLie)
    }

    /// 交給 AI 教練的規格摘要
    var summaryLines: [String] {
        [
            "原廠規格（AI 網路查詢，可信度 \(confidenceLabel)）：\(model)\(year.isEmpty ? "" : "（\(year)）")",
            lofts.isEmpty ? "" : "可選桿面角度：\(lofts.joined(separator: "、"))",
            sleeve.isEmpty ? "套筒：不可調或未查到" : "套筒：\(sleeve)",
            weightSystem.isEmpty ? "配重：不可調或未查到" : "配重系統：\(weightSystem)",
            character.isEmpty ? "" : "設計特性：\(character)",
        ].filter { !$0.isEmpty }
    }
}

/// 球袋中的一支桿。木桿記球頭與配重／套筒、桿身轉折點；鐵桿只記桿頭與桿身重量、硬度。
struct BagClub: Codable, Identifiable, Equatable {
    var id = UUID()
    var club: String
    var brand = ""
    var model = ""
    var version = ""
    var loft = ""
    var adjustable = Adjustability()
    /// 目前的配重／套筒設定（木桿）
    var adjustments = ""
    var shaftModel = ""
    var shaftWeight: Int?
    var flex = ""
    /// 轉折點（木桿）：低／中低／中／中高／高
    var kickPoint = ""
    var notes = ""
    var specs: ClubSpecs?

    static let flexOptions = ["L", "A", "R", "SR", "S", "X", "TX"]
    static let kickPointOptions = ["低", "中低", "中", "中高", "高"]
    static let brandSuggestions = ["TaylorMade", "Callaway", "Titleist", "PING", "Cobra", "Mizuno", "Srixon", "Honma", "XXIO", "PXG", "Bridgestone", "Cleveland"]

    /// 木桿類（1 號木、球道木、小雞腿）
    static func isWoodType(_ club: String) -> Bool {
        club.contains("木") || club.contains("小雞腿") || club.contains("混血") || club.range(of: "driver|wood|hybrid", options: [.regularExpression, .caseInsensitive]) != nil
    }

    var isWood: Bool { Self.isWoodType(club) }

    /// 桿頭顯示名稱＝廠牌＋型號＋版本
    var headName: String {
        [brand, model, version].map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }.joined(separator: " ")
    }

    /// 桿身一行說明：型號、重量、硬度、轉折點
    var shaftLine: String {
        [
            shaftModel,
            shaftWeight.map { "\($0) 克" } ?? "",
            flex.isEmpty ? "" : "\(flex) 硬度",
            isWood && !kickPoint.isEmpty ? "\(kickPoint)轉折" : "",
        ].filter { !$0.isEmpty }.joined(separator: "，")
    }

    /// 給 AI 教練的球具說明
    var coachLines: [String] {
        var lines: [String] = []
        if !headName.isEmpty { lines.append("桿頭：\(headName)\(loft.isEmpty ? "" : "，\(loft)")") }
        if isWood {
            var adj: [String] = []
            if !adjustable.weights.isEmpty { adj.append("配重可移往" + adjustable.weights.map(\.shortLabel).joined(separator: "、")) }
            if adjustable.sleeveLoft { adj.append("套筒可調 Loft") }
            if adjustable.sleeveLie { adj.append("套筒可調 Lie") }
            if !adj.isEmpty { lines.append("可調整：" + adj.joined(separator: "；")) }
            if !adjustments.isEmpty { lines.append("目前配重／套筒設定：\(adjustments)") }
        }
        if !shaftLine.isEmpty { lines.append("桿身：\(shaftLine)") }
        if !notes.isEmpty { lines.append("備註：\(notes)") }
        lines += specs?.summaryLines ?? []
        return lines
    }
}

/// 球袋存在 UserDefaults（資料很小）
@MainActor
final class BagStore: ObservableObject {
    @Published private(set) var clubs: [BagClub] = []
    private static let key = "golfBag"

    init() {
        if let data = UserDefaults.standard.data(forKey: Self.key),
           let saved = try? JSONDecoder().decode([BagClub].self, from: data) {
            clubs = saved
        }
    }

    func club(for name: String) -> BagClub? {
        clubs.first { $0.club == name }
    }

    func save(_ club: BagClub) {
        if let i = clubs.firstIndex(where: { $0.id == club.id }) {
            clubs[i] = club
        } else {
            clubs.append(club)
        }
        clubs.sort { (ShotSetup.clubs.firstIndex(of: $0.club) ?? 99) < (ShotSetup.clubs.firstIndex(of: $1.club) ?? 99) }
        persist()
    }

    func delete(_ club: BagClub) {
        clubs.removeAll { $0.id == club.id }
        persist()
    }

    private func persist() {
        if let data = try? JSONEncoder().encode(clubs) {
            UserDefaults.standard.set(data, forKey: Self.key)
        }
    }
}
