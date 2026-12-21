import Foundation

/// 下場記分：9 或 18 洞，全部存在手機，沒有網路也能用。
/// 邏輯與網頁版 web/src/round/score.ts 相同。
enum Fairway: String, Codable, CaseIterable, Identifiable {
    case left, hit, right
    var id: String { rawValue }
    var label: String {
        switch self {
        case .left: return "偏左"
        case .hit: return "球道"
        case .right: return "偏右"
        }
    }
}

struct HoleScore: Codable, Equatable {
    var par: Int
    var strokes: Int?
    var putts: Int?
    /// 只有四桿洞、五桿洞記
    var fairway: Fairway?
    var penalties: Int?
}

struct Round: Codable, Identifiable, Equatable {
    var id = UUID()
    var createdAt = Date()
    var course: String
    /// 9 或 18
    var holes: Int
    /// 9 洞時從第幾洞開始（1 或 10）
    var startHole: Int
    var scores: [HoleScore]
    var note = ""
    var finishedAt: Date?

    func holeNumber(_ index: Int) -> Int { startHole + index }
}

enum Scoring {
    /// 一般 72 桿球場的預設標準桿
    static let defaultPars = [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 3, 5, 4, 4, 3, 4, 5, 4]

    /// 同一個球場最近一次的各洞標準桿，用來帶入新的一場
    static func lastPars(_ rounds: [Round], course: String, holes: Int, startHole: Int) -> [Int]? {
        let name = course.trimmingCharacters(in: .whitespaces)
        guard !name.isEmpty else { return nil }
        for r in rounds.sorted(by: { $0.createdAt > $1.createdAt }) where r.course.trimmingCharacters(in: .whitespaces) == name {
            var full = [Int?](repeating: nil, count: 18)
            for (i, s) in r.scores.enumerated() where r.startHole - 1 + i < 18 { full[r.startHole - 1 + i] = s.par }
            let want = Array(full[(startHole - 1)..<(startHole - 1 + holes)])
            if want.allSatisfy({ $0 != nil }) { return want.compactMap { $0 } }
        }
        return nil
    }

    static func newRound(course: String, holes: Int, startHole: Int, rounds: [Round], now: Date = Date()) -> Round {
        let start = holes == 18 ? 1 : startHole
        let pars = lastPars(rounds, course: course, holes: holes, startHole: start)
            ?? Array(defaultPars[(start - 1)..<(start - 1 + holes)])
        return Round(createdAt: now, course: course.trimmingCharacters(in: .whitespaces), holes: holes, startHole: start,
                     scores: pars.map { HoleScore(par: $0) })
    }

    /// 過去去過的球場（新的在前）
    static func knownCourses(_ rounds: [Round]) -> [String] {
        var out: [String] = []
        for r in rounds.sorted(by: { $0.createdAt > $1.createdAt }) {
            let name = r.course.trimmingCharacters(in: .whitespaces)
            if !name.isEmpty, !out.contains(name) { out.append(name) }
        }
        return out
    }

    /// 上果嶺：用的桿數 ≤ 標準桿 − 2
    static func isGir(_ h: HoleScore) -> Bool? {
        guard let s = h.strokes, let p = h.putts else { return nil }
        return s - p <= h.par - 2
    }

    static func scoreName(_ h: HoleScore) -> String? {
        guard let s = h.strokes else { return nil }
        let d = s - h.par
        if s == 1 { return "一桿進洞" }
        if d <= -2 { return "老鷹" }
        if d == -1 { return "小鳥" }
        if d == 0 { return "標準桿" }
        if d == 1 { return "柏忌" }
        if d == 2 { return "雙柏忌" }
        return "+\(d)"
    }

    static func toParText(_ n: Int) -> String { n == 0 ? "E" : n > 0 ? "+\(n)" : "\(n)" }

    struct Stats: Equatable {
        var played = 0
        var strokes = 0
        var par = 0
        var toPar: Int { strokes - par }
        var front: Int?
        var back: Int?
        var putts: Int?
        var puttHoles = 0
        var threePutts = 0
        var onePutts = 0
        var fairwayHit = 0
        var fairwayLeft = 0
        var fairwayRight = 0
        var fairwayTotal = 0
        var girHit = 0
        var girTotal = 0
        var penalties = 0
        var eagle = 0
        var birdie = 0
        var parCount = 0
        var bogey = 0
        var double = 0
        var worse = 0
        /// 三、四、五桿洞的平均桿數
        var parAvg: [Int: Double] = [:]
    }

    static func stats(_ round: Round) -> Stats {
        var s = Stats()
        var puttSum = 0
        var byPar: [Int: [Int]] = [:]
        for h in round.scores {
            guard let st = h.strokes else { continue }
            s.played += 1
            s.strokes += st
            s.par += h.par
            s.penalties += h.penalties ?? 0
            byPar[h.par, default: []].append(st)
            if let p = h.putts {
                s.puttHoles += 1
                puttSum += p
                if p >= 3 { s.threePutts += 1 }
                if p == 1 { s.onePutts += 1 }
            }
            if h.par >= 4, let f = h.fairway {
                s.fairwayTotal += 1
                switch f {
                case .hit: s.fairwayHit += 1
                case .left: s.fairwayLeft += 1
                case .right: s.fairwayRight += 1
                }
            }
            if let g = isGir(h) {
                s.girTotal += 1
                if g { s.girHit += 1 }
            }
            let d = st - h.par
            if d <= -2 { s.eagle += 1 } else if d == -1 { s.birdie += 1 } else if d == 0 { s.parCount += 1 } else if d == 1 { s.bogey += 1 } else if d == 2 { s.double += 1 } else { s.worse += 1 }
        }
        if s.puttHoles > 0 { s.putts = puttSum }
        for p in [3, 4, 5] {
            if let list = byPar[p], !list.isEmpty { s.parAvg[p] = Double(list.reduce(0, +)) / Double(list.count) }
        }
        if round.holes == 18 {
            s.front = nineSum(round, from: 0)
            s.back = nineSum(round, from: 9)
        }
        return s
    }

    private static func nineSum(_ round: Round, from: Int) -> Int? {
        guard round.scores.count >= from + 9 else { return nil }
        var total = 0
        for h in round.scores[from..<(from + 9)] {
            guard let s = h.strokes else { return nil }
            total += s
        }
        return total
    }

    private static func pct(_ a: Int, _ b: Int) -> String { "\(Int((Double(a) / Double(b) * 100).rounded()))%" }

    /// 一行一行的數據摘要
    static func statLines(_ s: Stats) -> [String] {
        var out: [String] = []
        if let putts = s.putts {
            out.append("推桿 \(putts)（每洞 \(String(format: "%.1f", Double(putts) / Double(s.puttHoles)))）・三推 \(s.threePutts) 洞・一推 \(s.onePutts) 洞")
        }
        if s.fairwayTotal > 0 {
            out.append("球道命中 \(s.fairwayHit)/\(s.fairwayTotal)（\(pct(s.fairwayHit, s.fairwayTotal))）・偏左 \(s.fairwayLeft)・偏右 \(s.fairwayRight)")
        }
        if s.girTotal > 0 { out.append("上果嶺 \(s.girHit)/\(s.girTotal)（\(pct(s.girHit, s.girTotal))）") }
        if s.penalties > 0 { out.append("罰桿 \(s.penalties)") }
        var avg: [String] = []
        for p in [3, 4, 5] {
            if let a = s.parAvg[p] { avg.append("\(p) 桿洞 \(String(format: "%.1f", a))") }
        }
        if !avg.isEmpty { out.append("平均：" + avg.joined(separator: "・")) }
        return out
    }

    struct Insight: Equatable, Identifiable {
        var title: String
        var detail: String
        var drill: String
        var id: String { title }
    }

    /// 依這場的數據給幾條練習建議（最多三條，重要的在前）
    static func insights(_ s: Stats) -> [Insight] {
        guard s.played >= 3 else { return [] }
        var out: [(weight: Double, item: Insight)] = []
        if s.puttHoles >= 3, let putts = s.putts {
            let perHole = Double(putts) / Double(s.puttHoles)
            if s.threePutts >= 2 || perHole > 2 {
                out.append((Double(s.threePutts) * 2 + (perHole - 2) * 10,
                            Insight(title: "推桿掉桿", detail: "每洞 \(String(format: "%.1f", perHole)) 推，三推 \(s.threePutts) 洞",
                                    drill: "練長推距離感：從 10、15、20 步各推 5 球，目標停在洞口 1 步內")))
            }
        }
        if s.fairwayTotal >= 3 {
            let rate = Double(s.fairwayHit) / Double(s.fairwayTotal)
            if rate < 0.4 {
                let l = Double(s.fairwayLeft), r = Double(s.fairwayRight)
                let side = l > r * 1.5 ? "偏左居多" : r > l * 1.5 ? "偏右居多" : "左右都有"
                out.append(((0.4 - rate) * 20 + 2,
                            Insight(title: "開球上球道太少", detail: "命中 \(s.fairwayHit)/\(s.fairwayTotal)，\(side)",
                                    drill: "練習場用一號木或三號木打 10 球，設定兩根旗桿當球道，計算落在中間的球數")))
            }
        }
        if s.girTotal >= 3, Double(s.girHit) / Double(s.girTotal) < 0.2 {
            out.append((3, Insight(title: "很少標準桿上果嶺", detail: "上果嶺 \(s.girHit)/\(s.girTotal)",
                                   drill: "練 100 碼內：挖起桿、九號鐵各打 10 球，記下打到 10 碼範圍內的球數")))
        }
        let big = s.double + s.worse
        if big >= 3 {
            out.append((Double(big + s.worse), Insight(title: "雙柏忌以上太多", detail: "\(big) 洞雙柏忌以上",
                                                       drill: "遇到麻煩先安全救出回球道，不要硬打；練習場多練切桿與沙坑救球")))
        }
        if s.penalties >= 2 {
            out.append((Double(s.penalties) * 1.5, Insight(title: "罰桿偏多", detail: "共 \(s.penalties) 桿罰桿",
                                                          drill: "有 OB 或水障礙的洞改用好控制的球桿開球，先求安全")))
        }
        out.sort { $0.weight > $1.weight }
        return out.prefix(3).map { $0.item }
    }

    /// 純文字記分卡（分享到 Line）
    static func text(_ round: Round) -> String {
        let s = stats(round)
        var lines = ["⛳ \(round.course.isEmpty ? "未命名球場" : round.course)・\(DailyReport.label(DailyReport.startOfDay(round.createdAt)))"]
        lines.append("\(round.holes) 洞 \(s.strokes) 桿（\(toParText(s.toPar))）" + (s.played < round.holes ? "・已打 \(s.played) 洞" : ""))
        if let f = s.front, let b = s.back { lines.append("前九 \(f)・後九 \(b)") }
        lines.append(contentsOf: statLines(s))
        var holes: [String] = []
        for (i, h) in round.scores.enumerated() {
            if let st = h.strokes { holes.append("\(round.holeNumber(i)):\(st)") }
        }
        if !holes.isEmpty { lines.append("逐洞 " + holes.joined(separator: " ")) }
        let tips = insights(s)
        if !tips.isEmpty { lines.append("下次練習：" + tips.map(\.title).joined(separator: "、")) }
        let note = round.note.trimmingCharacters(in: .whitespacesAndNewlines)
        if !note.isEmpty { lines.append("備註：\(note)") }
        return lines.joined(separator: "\n")
    }
}

/// 記分存在 Documents/rounds.json；寫檔成功才改記憶體
@MainActor
final class RoundStore: ObservableObject {
    @Published private(set) var rounds: [Round] = []
    @Published var saveError: String?

    /// 寫入檔案；測試時可換成會失敗的版本做故障注入
    var write: (Data, URL) throws -> Void = { data, url in try data.write(to: url, options: .atomic) }

    private let file: URL

    init(directory: URL? = nil) {
        let dir = directory ?? FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        file = dir.appendingPathComponent("rounds.json")
        if let data = try? Data(contentsOf: file), let saved = try? JSONDecoder().decode([Round].self, from: data) {
            rounds = saved.sorted { $0.createdAt > $1.createdAt }
        }
    }

    func round(id: UUID) -> Round? { rounds.first { $0.id == id } }

    func trySave(_ round: Round) throws {
        var next = rounds
        if let i = next.firstIndex(where: { $0.id == round.id }) {
            next[i] = round
        } else {
            next.insert(round, at: 0)
        }
        try persist(next)
        rounds = next
    }

    func tryDelete(_ id: UUID) throws {
        let next = rounds.filter { $0.id != id }
        try persist(next)
        rounds = next
    }

    /// 畫面用：失敗時不改資料，改由 saveError 提示
    @discardableResult
    func save(_ round: Round) -> Bool {
        do {
            try trySave(round)
            return true
        } catch {
            saveError = "記分沒有存起來，手機空間可能不足。"
            return false
        }
    }

    func delete(_ id: UUID) {
        do { try tryDelete(id) } catch { saveError = "刪除失敗，請再試一次。" }
    }

    private func persist(_ list: [Round]) throws {
        let data = try JSONEncoder().encode(list)
        try write(data, file)
    }
}
