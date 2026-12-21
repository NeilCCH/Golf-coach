import Foundation

/// 練習任務：把一項建議存下來，之後同一支桿的練習自動用同一個指標複測。
/// 沒辦法自動量的建議（例如姿勢），可以手動記一筆結果。
/// 邏輯與網頁版 web/src/practice/tasks.ts 相同。
enum TaskMetric: String, Codable, CaseIterable, Identifiable {
    case ratio, smash, offline, carrySpread, carry, aoa

    var id: String { rawValue }

    enum Better { case higher, lower, toward3 }

    var label: String {
        switch self {
        case .ratio: return "節奏比"
        case .smash: return "擊球效率"
        case .offline: return "出球方向偏離（每球平均）"
        case .carrySpread: return "Carry 最遠最近差"
        case .carry: return "平均 Carry"
        case .aoa: return "入射角"
        }
    }

    var unit: String {
        switch self {
        case .ratio: return " : 1"
        case .smash: return ""
        case .offline, .aoa: return "°"
        case .carrySpread, .carry: return " 碼"
        }
    }

    var digits: Int {
        switch self {
        case .ratio, .offline, .aoa: return 1
        case .smash: return 2
        case .carrySpread, .carry: return 0
        }
    }

    var better: Better {
        switch self {
        case .ratio: return .toward3
        case .smash, .carry, .aoa: return .higher
        case .offline, .carrySpread: return .lower
        }
    }

    /// 從哪裡量
    var from: String { self == .ratio ? "影片" : "模擬器" }

    /// 預設練法（自己新增任務時用）
    var drill: String {
        switch self {
        case .ratio: return "用口令「一、二、三－打」練習，讓上桿時間約為下桿的 3 倍"
        case .smash: return "先用七、八成力量打，用打點貼紙確認打點集中在甜蜜點"
        case .offline: return "固定站位、球位和瞄準，先把出球方向收斂到左右 2° 內"
        case .carrySpread: return "固定準備流程與球位，每次調整只改一件事"
        case .carry: return "維持節奏和打點，再慢慢加速"
        case .aoa: return "球位放在前腳跟內側，Tee 架高，準備時上半身微微往後傾"
        }
    }
}

struct PracticeTask: Codable, Identifiable, Equatable {
    struct Baseline: Codable, Equatable {
        var day: Date
        var value: Double
        var n: Int
        var conditions: [String]
    }

    struct Note: Codable, Equatable, Identifiable {
        var id = UUID()
        var day: Date
        var text: String
    }

    var id = UUID()
    var createdAt = Date()
    var club: String
    var title: String
    /// 模擬器、影片或自訂
    var source: String
    var drill: [String]
    /// 下次檢查（文字）
    var target: String?
    /// 自動複測用的指標；沒有就只能手動記錄
    var metric: TaskMetric?
    /// 每次練幾球
    var balls = 10
    /// 存任務那天的數字
    var baseline: Baseline?
    var notes: [Note] = []
    var doneAt: Date?

    var isDone: Bool { doneAt != nil }
}

enum PracticeTasks {
    struct Measure: Equatable {
        var value: Double
        var n: Int
        /// 量測條件，例如「影片 5 支（後方機位）」
        var conditions: [String]
    }

    struct Attempt: Equatable, Identifiable {
        var day: Date
        var value: Double
        var n: Int
        var conditions: [String]
        /// 和基準的差，帶正負號；沒有基準時是空字串
        var delta: String
        var trend: Trend
        var met: Bool?
        /// 和基準條件不同的地方
        var differs: [String]
        var id: Date { day }
    }

    enum Trend: String {
        case better, worse, same
        var label: String {
            switch self {
            case .better: return "進步"
            case .worse: return "退步"
            case .same: return "持平"
            }
        }
    }

    /// 模擬器診斷對應的複測指標
    static let simMetric: [String: TaskMetric] = [
        "low-strike": .smash,
        "low-smash": .smash,
        "out-to-in": .offline,
        "open-face": .offline,
        "in-to-out": .offline,
        "closed-face": .offline,
        "negative-aoa": .aoa,
        "consistency": .carrySpread,
        "tempo": .ratio,
    ]

    /// 一項報告建議要用哪個指標複測
    static func metric(for item: DailyReport.CoachItem) -> TaskMetric? {
        if let rule = item.ruleID, let m = simMetric[rule] { return m }
        if item.title.contains("節奏") { return .ratio }
        return nil
    }

    static func roundTo(_ v: Double, _ digits: Int) -> Double {
        let p = pow(10.0, Double(digits))
        return (v * p).rounded() / p
    }

    static func format(_ metric: TaskMetric, _ value: Double) -> String {
        String(format: "%.\(metric.digits)f", roundTo(value, metric.digits)) + metric.unit
    }

    private static func mean(_ v: [Double]) -> Double { v.reduce(0, +) / Double(v.count) }

    /// 這一天這支桿的模擬器球：場次的球，加上影片手動輸入、沒有連到場次的模擬器數據
    private static func simPool(day: Date, club: String, shots: [ShotRecord], sims: [SimSession]) -> (pool: [SimShot], devices: [String]) {
        var pool: [SimShot] = []
        var devices: [String] = []
        for s in sims where s.club == club && DailyReport.startOfDay(s.createdAt) == day {
            let active = s.activeShots
            pool.append(contentsOf: active)
            let name = s.device.trimmingCharacters(in: .whitespaces)
            if !active.isEmpty, !name.isEmpty, !devices.contains(name) { devices.append(name) }
        }
        for s in shots where s.setup.club == club && DailyReport.startOfDay(s.createdAt) == day {
            guard let link = s.simLink, link.sessionID == nil, !link.values.isEmpty else { continue }
            pool.append(link.asShot.derived)
        }
        return (pool, devices)
    }

    /// 量某一天某支桿的指標；沒有資料就是 nil
    static func measure(_ metric: TaskMetric, day: Date, club: String, shots: [ShotRecord], sims: [SimSession]) -> Measure? {
        let day = DailyReport.startOfDay(day)
        if metric == .ratio {
            var ratios: [Double] = []
            var angles: [String] = []
            var device = 0
            for s in shots where s.setup.club == club && DailyReport.startOfDay(s.createdAt) == day {
                guard let t = TempoCorrection.effective(s, videos: shots) else { continue }
                ratios.append(t.ratio)
                if t.source == .device { device += 1 }
                let angle = s.setup.cameraAngle.label.replacingOccurrences(of: "（沿目標線）", with: "")
                if !angles.contains(angle) { angles.append(angle) }
            }
            if ratios.isEmpty { return nil }
            var conditions = ["影片 \(ratios.count) 支（\(angles.joined(separator: "、"))機位）"]
            if device > 0 { conditions.append("其中 \(device) 支用自填設備節奏") }
            return Measure(value: mean(ratios), n: ratios.count, conditions: conditions)
        }
        let (pool, devices) = simPool(day: day, club: club, shots: shots, sims: sims)
        let field: SimField
        switch metric {
        case .smash: field = .smash
        case .offline: field = .launchH
        case .carry, .carrySpread: field = .carry
        case .aoa: field = .aoa
        case .ratio: return nil
        }
        var values: [Double] = []
        for s in pool {
            guard let v = s[field], v.isFinite else { continue }
            values.append(metric == .offline ? abs(v) : v)
        }
        let deviceText = devices.isEmpty ? "" : "（\(devices.joined(separator: "、"))）"
        let conditions = ["模擬器 \(values.count) 球\(deviceText)"]
        if metric == .carrySpread {
            guard values.count >= 2, let hi = values.max(), let lo = values.min() else { return nil }
            return Measure(value: hi - lo, n: values.count, conditions: conditions)
        }
        if values.isEmpty { return nil }
        return Measure(value: mean(values), n: values.count, conditions: conditions)
    }

    /// 有資料的指標（自己新增任務時讓球友選）
    static func availableMetrics(day: Date, club: String, shots: [ShotRecord], sims: [SimSession]) -> [TaskMetric] {
        TaskMetric.allCases.filter { measure($0, day: day, club: club, shots: shots, sims: sims) != nil }
    }

    /// 達標的數字門檻（有的話）
    static func goalMet(_ metric: TaskMetric, _ value: Double, club: String) -> Bool? {
        switch metric {
        case .ratio: return value >= 2.5 && value <= 3.5
        case .offline: return value <= 2
        case .carrySpread: return value <= 15
        case .aoa: return value >= 0
        case .smash:
            guard let min = SimRanges.ideal(.smash, club: club, clubSpeed: nil)?.min else { return nil }
            return value >= min
        case .carry: return nil
        }
    }

    static func goalText(_ metric: TaskMetric, club: String) -> String? {
        switch metric {
        case .ratio: return "節奏比 2.5 ～ 3.5 : 1"
        case .offline: return "出球方向每球平均偏離 2° 內"
        case .carrySpread: return "Carry 最遠最近差 15 碼內"
        case .aoa: return "入射角 0° 以上"
        case .smash:
            guard let min = SimRanges.ideal(.smash, club: club, clubSpeed: nil)?.min else { return nil }
            return "擊球效率 ≥ \(String(format: "%.2f", min))"
        case .carry: return "平均 Carry 比基準遠"
        }
    }

    /// 和基準比：進步、退步或持平（用畫面上顯示的位數比）
    static func trend(_ metric: TaskMetric, base: Double, value: Double) -> Trend {
        let step = pow(10.0, Double(-metric.digits))
        let b = roundTo(base, metric.digits)
        let v = roundTo(value, metric.digits)
        let diff = roundTo(v - b, metric.digits)
        if abs(diff) < step / 2 { return .same }
        switch metric.better {
        case .higher: return diff > 0 ? .better : .worse
        case .lower: return diff < 0 ? .better : .worse
        case .toward3:
            let d0 = abs(b - 3)
            let d1 = abs(v - 3)
            if abs(d1 - d0) < step / 2 { return .same }
            return d1 < d0 ? .better : .worse
        }
    }

    /// 條件只比種類（機位、模擬器），不比球數
    static func conditionKind(_ c: String?) -> String {
        guard let c else { return "" }
        let stripped = c.replacingOccurrences(of: #"\d+ (支|球)"#, with: "", options: .regularExpression)
        return stripped.trimmingCharacters(in: .whitespaces)
    }

    /// 存任務之後，每次同一支桿的練習（自動量）
    static func attempts(_ task: PracticeTask, shots: [ShotRecord], sims: [SimSession]) -> [Attempt] {
        guard let metric = task.metric else { return [] }
        let base = task.baseline
        let startDay = DailyReport.startOfDay(base?.day ?? task.createdAt)
        var days = Set<Date>()
        for s in shots where s.setup.club == task.club { days.insert(DailyReport.startOfDay(s.createdAt)) }
        for s in sims where s.club == task.club { days.insert(DailyReport.startOfDay(s.createdAt)) }
        var out: [Attempt] = []
        for day in days.filter({ $0 > startDay }).sorted() {
            guard let m = measure(metric, day: day, club: task.club, shots: shots, sims: sims) else { continue }
            var delta = ""
            var trendValue = Trend.same
            var differs: [String] = []
            if let base {
                let diff = roundTo(roundTo(m.value, metric.digits) - roundTo(base.value, metric.digits), metric.digits)
                // 差值的單位：節奏比和擊球效率不帶單位
                let unit = (metric == .ratio || metric == .smash) ? "" : metric.unit
                if diff == 0 {
                    delta = "持平"
                } else {
                    delta = (diff > 0 ? "+" : "") + String(format: "%.\(metric.digits)f", diff) + unit
                }
                trendValue = trend(metric, base: base.value, value: m.value)
                if let b0 = base.conditions.first, conditionKind(m.conditions.first) != conditionKind(b0) {
                    differs.append("基準：\(b0)；這次：\(m.conditions.first ?? "")")
                }
            }
            out.append(Attempt(day: day, value: m.value, n: m.n, conditions: m.conditions, delta: delta, trend: trendValue,
                               met: goalMet(metric, roundTo(m.value, metric.digits), club: task.club), differs: differs))
        }
        return out
    }

    /// 從報告的一項建議建立任務，基準用那一天的數字
    static func task(from item: DailyReport.CoachItem, club: String, day: Date, shots: [ShotRecord], sims: [SimSession], now: Date = Date()) -> PracticeTask {
        let chosen: TaskMetric? = Self.metric(for: item)
        let day = DailyReport.startOfDay(day)
        var baseline: PracticeTask.Baseline?
        if let metric = chosen, let m = measure(metric, day: day, club: club, shots: shots, sims: sims) {
            baseline = PracticeTask.Baseline(day: day, value: m.value, n: m.n, conditions: m.conditions)
        }
        return PracticeTask(createdAt: now, club: club, title: item.title, source: item.source, drill: item.drill,
                            target: item.target ?? chosen.flatMap { goalText($0, club: club) },
                            metric: chosen, baseline: baseline)
    }

    /// 自訂任務的標題；中英文之間空一格
    static func title(for metric: TaskMetric) -> String {
        let label = metric.label
        if let first = label.unicodeScalars.first, first.isASCII, CharacterSet.alphanumerics.contains(first) {
            return "改善 \(label)"
        }
        return "改善\(label)"
    }

    /// 自己用一個指標建立任務（五球練習頁）
    static func task(metric: TaskMetric, club: String, day: Date, shots: [ShotRecord], sims: [SimSession], now: Date = Date()) -> PracticeTask {
        let day = DailyReport.startOfDay(day)
        var baseline: PracticeTask.Baseline?
        if let m = measure(metric, day: day, club: club, shots: shots, sims: sims) {
            baseline = PracticeTask.Baseline(day: day, value: m.value, n: m.n, conditions: m.conditions)
        }
        return PracticeTask(createdAt: now, club: club, title: title(for: metric), source: "自訂", drill: [metric.drill],
                            target: goalText(metric, club: club), metric: metric, baseline: baseline)
    }

    /// 同一支桿、同一個標題、還在進行的任務
    static func sameActive(_ tasks: [PracticeTask], club: String, title: String) -> PracticeTask? {
        tasks.first { !$0.isDone && $0.club == club && $0.title == title }
    }
}

/// 練習任務存在 Documents/tasks.json；寫檔成功才改記憶體
@MainActor
final class TaskStore: ObservableObject {
    @Published private(set) var tasks: [PracticeTask] = []
    /// 存檔失敗時給畫面顯示的訊息
    @Published var saveError: String?

    /// 寫入檔案；測試時可換成會失敗的版本做故障注入
    var write: (Data, URL) throws -> Void = { data, url in try data.write(to: url, options: .atomic) }

    private let file: URL

    init(directory: URL? = nil) {
        let dir = directory ?? FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        file = dir.appendingPathComponent("tasks.json")
        if let data = try? Data(contentsOf: file), let saved = try? JSONDecoder().decode([PracticeTask].self, from: data) {
            tasks = saved
        }
    }

    var active: [PracticeTask] { tasks.filter { !$0.isDone } }

    func task(id: UUID) -> PracticeTask? { tasks.first { $0.id == id } }

    func trySave(_ task: PracticeTask) throws {
        var next = tasks
        if let i = next.firstIndex(where: { $0.id == task.id }) {
            next[i] = task
        } else {
            next.insert(task, at: 0)
        }
        try persist(next)
        tasks = next
    }

    func tryDelete(_ id: UUID) throws {
        let next = tasks.filter { $0.id != id }
        try persist(next)
        tasks = next
    }

    /// 畫面用：失敗時不改資料，改由 saveError 提示
    func save(_ task: PracticeTask) {
        do { try trySave(task) } catch { saveError = "練習任務沒有存起來，手機空間可能不足。" }
    }

    func delete(_ id: UUID) {
        do { try tryDelete(id) } catch { saveError = "刪除失敗，請再試一次。" }
    }

    private func persist(_ list: [PracticeTask]) throws {
        let data = try JSONEncoder().encode(list)
        try write(data, file)
    }
}
