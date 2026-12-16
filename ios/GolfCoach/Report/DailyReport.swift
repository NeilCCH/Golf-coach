import Foundation

/// 每日練習報告：依球桿整理當天的模擬器和揮桿影片，含今天與累積的平均距離。
/// 邏輯與網頁版 web/src/report/daily.ts 相同。
struct DailyReport: Equatable {
    struct Distance: Equatable {
        var carry: Double?
        var total: Double?
        /// 有 Carry 的球數
        var shots: Int
        var clubSpeed: Double? = nil
        var ballSpeed: Double? = nil
        var smash: Double? = nil
    }

    struct SimPart: Equatable {
        var sessions: Int
        var shots: Int
        var clubSpeed: Double?
        var ballSpeed: Double?
        var smash: Double?
        var carry: Double?
        var carrySpread: Double?
        var total: Double?
        var ballFlight: String?
        var issues: [String]
    }

    struct TempoPart: Equatable {
        var backswing: Double
        var downswing: Double
        var ratio: Double
        var device: Int
        var video: Int
    }

    struct Headline: Equatable {
        var text: String
        var count: Int
    }

    struct VideoPart: Equatable {
        var count: Int
        var tempo: TempoPart?
        var estimatedCarry: (lo: Double, hi: Double, n: Int)?
        var headlines: [Headline]

        static func == (a: VideoPart, b: VideoPart) -> Bool {
            a.count == b.count && a.tempo == b.tempo && a.headlines == b.headlines
                && a.estimatedCarry?.lo == b.estimatedCarry?.lo && a.estimatedCarry?.hi == b.estimatedCarry?.hi
        }
    }

    /// 一條教練回饋：問題、證據、練習方法、下次檢查的目標
    struct CoachItem: Equatable, Identifiable {
        var title: String
        /// 「模擬器」或「影片」
        var source: String
        var severity: Severity?
        var evidence: [String]
        var drill: [String]
        var target: String?
        /// 今天出現幾次
        var count: Int
        var id: String { title }
    }

    /// 這支桿上一次練習的數字，用來比進步
    struct Previous: Equatable {
        var day: Date
        var carry: Double?
        var smash: Double?
        var carrySpread: Double?
        var ratio: Double?
    }

    struct ClubDay: Equatable, Identifiable {
        var club: String
        var name: String
        var sim: SimPart?
        var video: VideoPart?
        /// 這支桿累積到這一天的模擬器平均距離（含這一天）
        var history: Distance
        /// 教練回饋，重要的在前，最多 3 條
        var coach: [CoachItem] = []
        /// 器材建議（模擬器診斷）
        var equipment: [EquipmentNote] = []
        var previous: Previous? = nil
        var id: String { club }
    }

    struct MenuStep: Equatable, Identifiable {
        var title: String
        var detail: String
        var balls: String?
        var id: String { title }
    }

    struct Focus: Equatable {
        var club: String
        var title: String
        var how: String?
    }

    var day: Date
    var videoCount: Int
    var simSessions: Int
    var simShots: Int
    var clubs: [ClubDay]
    var focus: Focus?
    /// 今日總評（兩三句）
    var summary: [String] = []
    /// 下次練習菜單
    var menu: [MenuStep] = []

    // MARK: - 日期

    static func startOfDay(_ d: Date) -> Date { Calendar.current.startOfDay(for: d) }

    /// 有練習紀錄的日子，新的在前
    static func practiceDays(shots: [ShotRecord], sims: [SimSession]) -> [Date] {
        let days = Set(shots.map { startOfDay($0.createdAt) } + sims.filter { !$0.activeShots.isEmpty }.map { startOfDay($0.createdAt) })
        return days.sorted(by: >)
    }

    static func label(_ day: Date) -> String {
        let f = DateFormatter()
        f.locale = Locale(identifier: "zh_TW")
        f.dateFormat = "yyyy/M/d（EEE）"
        return f.string(from: day)
    }

    // MARK: - 計算

    private static let notIssue = ["正常範圍", "需要重拍"]
    private static func isIssue(_ title: String) -> Bool { !notIssue.contains { title.contains($0) } }

    private static func distance(_ shots: [SimShot]) -> Distance {
        Distance(carry: SimMath.average(shots, .carry), total: SimMath.average(shots, .total),
                 shots: shots.filter { $0[.carry] != nil }.count,
                 clubSpeed: SimMath.average(shots, .clubSpeed), ballSpeed: SimMath.average(shots, .ballSpeed),
                 smash: SimMath.average(shots, .smash))
    }

    /// 模擬器每種問題，下次要看的數字
    static func simTarget(_ id: String, club: String, smash: Double?, clubSpeed: Double?) -> String? {
        switch id {
        case "low-strike":
            let min = SimRanges.ideal(.smash, club: club, clubSpeed: clubSpeed)?.min
            let smashText = min.map { String(format: "≥ %.2f", $0) } ?? "回到理想範圍"
            return "擊球效率 \(smashText)，後旋比今天少 300 rpm 以上"
        case "high-strike":
            return "起飛角和後旋回到理想範圍"
        case "out-to-in", "open-face", "in-to-out", "closed-face":
            return "出球方向平均在左右 2° 內、旋轉軸在 3° 內"
        case "low-smash":
            guard let smash else { return "擊球效率提高 0.03 以上" }
            return String(format: "擊球效率從 %.2f 提高到 %.2f 以上", smash, smash + 0.03)
        case "negative-aoa":
            return "入射角回到 0° 以上（理想 +2° ～ +5°）"
        case "consistency":
            return "Carry 最遠最近差 15 碼內、出球方向差 4° 內"
        case "tempo":
            return "節奏比回到 2.5 ～ 3.5 : 1"
        default:
            return nil
        }
    }

    private static func tempo(of videos: [ShotRecord], all: [ShotRecord]) -> TempoPart? {
        let tempos: [TempoCorrection.Effective] = videos.compactMap { TempoCorrection.effective($0, videos: all) }
        guard !tempos.isEmpty else { return nil }
        let back: Double = tempos.map(\.backswing).reduce(0, +)
        let down: Double = tempos.map(\.downswing).reduce(0, +)
        let n = Double(tempos.count)
        let device = tempos.filter { $0.source == .device }.count
        return TempoPart(backswing: back / n, downswing: down / n, ratio: back / down, device: device, video: tempos.count - device)
    }

    /// 這支桿在這一天之前最近一次練習
    private static func previous(club: String, before start: Date, shots allShots: [ShotRecord], sims allSims: [SimSession]) -> Previous? {
        let sims: [SimSession] = allSims.filter { $0.club == club && !$0.activeShots.isEmpty && $0.createdAt < start }
        let vids: [ShotRecord] = allShots.filter { $0.setup.club == club && $0.createdAt < start }
        let days: [Date] = sims.map { startOfDay($0.createdAt) } + vids.map { startOfDay($0.createdAt) }
        guard let last = days.max() else { return nil }
        let simShots: [SimShot] = sims.filter { startOfDay($0.createdAt) == last }.flatMap(\.activeShots)
        let t = tempo(of: vids.filter { startOfDay($0.createdAt) == last }, all: allShots)
        return Previous(day: last, carry: SimMath.average(simShots, .carry), smash: SimMath.average(simShots, .smash),
                        carrySpread: SimMath.spread(simShots, .carry), ratio: t?.ratio)
    }

    private typealias IssueEntry = (n: Int, high: Bool, d: SimDiagnosis, first: Int)
    private typealias HeadlineEntry = (n: Int, fb: CoachFeedback, first: Int)

    static func build(day: Date, shots allShots: [ShotRecord], sims allSims: [SimSession], profileDriverCarry: String? = nil) -> DailyReport {
        let start = startOfDay(day)
        guard let end = Calendar.current.date(byAdding: .day, value: 1, to: start) else {
            return DailyReport(day: start, videoCount: 0, simSessions: 0, simShots: 0, clubs: [])
        }
        let shots: [ShotRecord] = allShots.filter { $0.createdAt >= start && $0.createdAt < end }
        let sims: [SimSession] = allSims
            .filter { $0.createdAt >= start && $0.createdAt < end && !$0.activeShots.isEmpty }
            .sorted { $0.createdAt < $1.createdAt }
        let order = { (c: String) -> Int in ShotSetup.clubs.firstIndex(of: c) ?? ShotSetup.clubs.count }
        let clubs: [String] = Set(shots.map(\.setup.club) + sims.map(\.club)).sorted { a, b in
            order(a) != order(b) ? order(a) < order(b) : a < b
        }

        var focus: Focus?
        var focusWeight = 0

        // 用一般迴圈而不是 map 閉包：閉包太長時編譯器推不出型別
        var clubDays: [ClubDay] = []
        for club in clubs {
            let historyShots: [SimShot] = allSims.filter { $0.club == club && $0.createdAt < end }.flatMap(\.activeShots)
            var out = ClubDay(club: club, name: ClubNames.display(club), sim: nil, video: nil, history: distance(historyShots))
            out.previous = previous(club: club, before: start, shots: allShots, sims: allSims)

            let clubSims: [SimSession] = sims.filter { $0.club == club }
            if !clubSims.isEmpty {
                let simShots: [SimShot] = clubSims.flatMap(\.activeShots)
                let analyses: [SimAnalysis] = clubSims.map { SimDiagnose.analyze($0) }
                // 同一個問題出現在幾場；證據用最後一場的
                var issueCount: [String: IssueEntry] = [:]
                var seen = 0
                for a in analyses {
                    for d in a.diagnoses {
                        var e: IssueEntry = issueCount[d.title] ?? (n: 0, high: false, d: d, first: seen)
                        e.n += 1
                        e.high = e.high || d.severity == .high
                        e.d = d
                        issueCount[d.title] = e
                        seen += 1
                    }
                    for note in a.equipment where !out.equipment.contains(where: { $0.text == note.text }) {
                        out.equipment.append(note)
                    }
                }
                // 嚴重的在前，再依出現次數、先出現的在前
                let issues = issueCount.sorted { (a, b) -> Bool in
                    if a.value.high != b.value.high { return a.value.high }
                    if a.value.n != b.value.n { return a.value.n > b.value.n }
                    return a.value.first < b.value.first
                }
                let smash = SimMath.average(simShots, .smash)
                let clubSpeed = SimMath.average(simShots, .clubSpeed)
                out.sim = SimPart(
                    sessions: clubSims.count, shots: simShots.count,
                    clubSpeed: clubSpeed, ballSpeed: SimMath.average(simShots, .ballSpeed),
                    smash: smash, carry: SimMath.average(simShots, .carry),
                    carrySpread: SimMath.spread(simShots, .carry), total: SimMath.average(simShots, .total),
                    ballFlight: analyses.compactMap(\.ballFlight).first,
                    issues: issues.prefix(3).map(\.key)
                )
                for (title, e) in issues.prefix(2) {
                    let item = CoachItem(title: title, source: "模擬器", severity: e.d.severity,
                                         evidence: Array(e.d.evidence.prefix(3)), drill: Array(e.d.advice.prefix(2)),
                                         target: simTarget(e.d.id, club: club, smash: smash, clubSpeed: clubSpeed), count: e.n)
                    out.coach.append(item)
                }
                if let top = issues.first {
                    let weight = (top.value.high ? 1000 : 500) + simShots.count
                    if weight > focusWeight {
                        focusWeight = weight
                        focus = Focus(club: club, title: top.key, how: top.value.d.advice.first)
                    }
                }
            }

            let clubVideos: [ShotRecord] = shots.filter { $0.setup.club == club }
            if !clubVideos.isEmpty {
                var headlineCount: [String: HeadlineEntry] = [:]
                var estimates: [SpeedEstimator.Range] = []
                for (i, s) in clubVideos.enumerated() {
                    guard let m = s.metrics else { continue }
                    let fb: CoachFeedback
                    if let c = s.coach {
                        fb = c
                    } else {
                        let t = TempoCorrection.effective(s, videos: allShots)
                        fb = RuleCoach.feedback(setup: s.setup, metrics: TempoCorrection.coachMetrics(m, t), simLink: s.simLink)
                    }
                    var e: HeadlineEntry = headlineCount[fb.headline] ?? (n: 0, fb: fb, first: i)
                    e.n += 1
                    headlineCount[fb.headline] = e
                    if let c = SpeedEstimator.estimate(for: s, videos: allShots, sims: allSims, profileDriverCarry: profileDriverCarry)?.carry {
                        estimates.append(c)
                    }
                }
                let headlines = headlineCount.sorted { (a, b) -> Bool in
                    a.value.n != b.value.n ? a.value.n > b.value.n : a.value.first < b.value.first
                }
                var estimated: (lo: Double, hi: Double, n: Int)?
                if !estimates.isEmpty {
                    let n = Double(estimates.count)
                    let lo: Double = estimates.map(\.lo).reduce(0, +) / n
                    let hi: Double = estimates.map(\.hi).reduce(0, +) / n
                    estimated = (lo: lo, hi: hi, n: estimates.count)
                }
                let headlineList: [Headline] = headlines.map { Headline(text: $0.key, count: $0.value.n) }
                out.video = VideoPart(count: clubVideos.count, tempo: tempo(of: clubVideos, all: allShots),
                                      estimatedCarry: estimated, headlines: headlineList)
                for (title, v) in headlines where isIssue(title) {
                    if out.coach.count >= 3 { break }
                    if out.coach.contains(where: { $0.title == title }) { continue }
                    let item = CoachItem(title: title, source: "影片", severity: nil,
                                         evidence: Array(v.fb.evidence.prefix(3)),
                                         drill: v.fb.drill.isEmpty ? [] : [v.fb.drill],
                                         target: v.fb.retestMetric.isEmpty ? nil : v.fb.retestMetric, count: v.n)
                    out.coach.append(item)
                }
                if let top = headlines.first(where: { isIssue($0.key) }) {
                    let weight = 100 * top.value.n + clubVideos.count
                    if weight > focusWeight {
                        focusWeight = weight
                        focus = Focus(club: club, title: top.key, how: top.value.fb.drill)
                    }
                }
            }
            out.equipment = Array(out.equipment.prefix(3))
            clubDays.append(out)
        }

        var report = DailyReport(day: start, videoCount: shots.count, simSessions: sims.count,
                                 simShots: sims.flatMap(\.activeShots).count, clubs: clubDays, focus: focus)
        report.summary = summaryLines(report)
        report.menu = practiceMenu(report)
        return report
    }

    // MARK: - 比較、總評、菜單

    struct CompareItem: Equatable, Identifiable {
        var label: String
        var text: String
        /// true 變好、false 變差、nil 差不多
        var better: Bool?
        var id: String { label }
    }

    private static func signed(_ v: Double, digits: Int, unit: String = "") -> String {
        let shown = String(format: "%.\(digits)f", abs(v))
        if (Double(shown) ?? 0) == 0 { return "持平" }
        return (v > 0 ? "+" : "−") + shown + unit
    }

    /// 跟這支桿上一次練習比
    static func compareItems(_ c: ClubDay) -> [CompareItem] {
        guard let p = c.previous else { return [] }
        var out: [CompareItem] = []
        if let today = c.sim?.carry, let before = p.carry {
            let d = today - before
            out.append(CompareItem(label: "Carry", text: signed(d, digits: 0, unit: " 碼"), better: abs(d) < 2 ? nil : d > 0))
        }
        if let today = c.sim?.smash, let before = p.smash {
            let d = today - before
            out.append(CompareItem(label: "擊球效率", text: signed(d, digits: 2), better: abs(d) < 0.01 ? nil : d > 0))
        }
        if let today = c.sim?.carrySpread, let before = p.carrySpread {
            let d = today - before
            out.append(CompareItem(label: "落點差距", text: signed(d, digits: 0, unit: " 碼"), better: abs(d) < 3 ? nil : d < 0))
        }
        if let ratio = c.video?.tempo?.ratio, let before = p.ratio {
            let closer = abs(ratio - 3) - abs(before - 3)
            out.append(CompareItem(label: "節奏比", text: String(format: "%.1f → %.1f", before, ratio),
                                   better: abs(closer) < 0.15 ? nil : closer < 0))
        }
        return out
    }

    /// 「12/10」
    static func shortDay(_ day: Date) -> String {
        let c = Calendar.current.dateComponents([.month, .day], from: day)
        return "\(c.month ?? 0)/\(c.day ?? 0)"
    }

    /// 今日總評：練了什麼、做得好的、最該處理的
    static func summaryLines(_ r: DailyReport) -> [String] {
        var lines: [String] = []
        var parts: [String] = []
        if r.simShots > 0 { parts.append("模擬器 \(r.simShots) 球") }
        if r.videoCount > 0 { parts.append("揮桿影片 \(r.videoCount) 支") }
        lines.append("今天練了 \(r.clubs.count) 支桿（\(r.clubs.map(\.name).joined(separator: "、"))），\(parts.joined(separator: "、"))。")

        var good: [String] = []
        for c in r.clubs {
            for it in compareItems(c) where it.better == true {
                good.append("\(c.name) \(it.label)比上次 \(it.text)")
            }
            if let t = c.video?.tempo, t.ratio >= 2.7, t.ratio <= 3.3, !good.contains(where: { $0.hasPrefix("\(c.name) 節奏") }) {
                good.append(String(format: "%@ 節奏 %.1f : 1 很穩", c.name, t.ratio))
            }
            if c.sim != nil && !c.coach.contains(where: { $0.source == "模擬器" }) {
                good.append("\(c.name) 模擬器數據都在正常範圍")
            }
        }
        if !good.isEmpty { lines.append("做得好：\(good.prefix(3).joined(separator: "；"))。") }

        if let f = r.focus {
            let count = r.clubs.first { $0.club == f.club }?.coach.first { $0.title == f.title }?.count ?? 1
            let times = count > 1 ? "（今天出現 \(count) 次）" : ""
            lines.append("最需要處理：\(ClubNames.display(f.club))的「\(f.title)」\(times)，下次練習先從這裡開始。")
        } else {
            lines.append("今天沒有明顯的問題，下次可以維持同樣的準備流程，多記錄幾球確認穩定度。")
        }
        return lines
    }

    /// 下次練習菜單：暖身 → 先改今天的重點 → 其他桿 → 用同一支桿測試
    static func practiceMenu(_ r: DailyReport) -> [MenuStep] {
        var steps = [MenuStep(title: "暖身", detail: "挖起桿或短鐵，七成力量，先找回擊球感覺", balls: "10 球")]
        let focusClub = r.clubs.first { $0.club == r.focus?.club }
        let focusItem = focusClub?.coach.first { $0.title == r.focus?.title } ?? focusClub?.coach.first
        if let fc = focusClub, let fi = focusItem {
            let detail = fi.drill.isEmpty ? "放慢速度，專心改這一點" : fi.drill.joined(separator: "；")
            steps.append(MenuStep(title: "\(fc.name)：\(fi.title)", detail: detail, balls: "20 球"))
        }
        for c in r.clubs where steps.count < 4 && c.club != focusClub?.club {
            guard let item = c.coach.first(where: { $0.severity != .low }) ?? c.coach.first, let drill = item.drill.first else { continue }
            steps.append(MenuStep(title: "\(c.name)：\(item.title)", detail: drill, balls: "10–15 球"))
        }
        if let fc = focusClub, let fi = focusItem {
            let look = fi.target.map { "「\($0)」" } ?? "數字有沒有比今天好"
            steps.append(MenuStep(title: "測試：\(fc.name)", detail: "正常揮桿，看\(look)", balls: "10 球"))
        } else {
            steps.append(MenuStep(title: "測試", detail: "每支桿正常揮 5 球，比較和今天的 Carry 與落點差距", balls: "每支 5 球"))
        }
        return steps
    }

    static func equipmentLabel(_ k: EquipmentNote.Kind) -> String {
        switch k {
        case .try: return "可以試"
        case .avoid: return "先不要"
        case .later: return "之後再考慮"
        }
    }

    // MARK: - 版面用

    /// 報告抬頭：「12.16」與「2026 年・星期三」
    static func dayParts(_ day: Date) -> (big: String, sub: String) {
        let c = Calendar.current.dateComponents([.year, .month, .day], from: day)
        let f = DateFormatter()
        f.locale = Locale(identifier: "zh_TW")
        f.dateFormat = "EEEE"
        return (String(format: "%d.%02d", c.month ?? 0, c.day ?? 0), "\(c.year ?? 0) 年・\(f.string(from: day))")
    }

    /// 今天平均 Carry 比累積平均多幾碼（累積有比今天更多球才算）
    static func carryDelta(_ c: ClubDay) -> Int? {
        guard let s = c.sim, let today = s.carry, let hist = c.history.carry, c.history.shots > s.shots else { return nil }
        return Int((today - hist).rounded())
    }

    /// 累積平均要不要顯示（累積比今天多球才有意義）
    static func showsHistory(_ c: ClubDay) -> Bool {
        c.history.carry != nil && c.history.shots > (c.sim?.shots ?? 0)
    }

    static func tempoSource(_ t: TempoPart) -> String {
        if t.device > 0 && t.video > 0 { return "自填設備 \(t.device) 支、影片量測 \(t.video) 支" }
        return t.device > 0 ? "自填設備數據（以此為準）" : "影片量測"
    }

    /// 動作重點：影片教練結論 + 模擬器看到的問題，最多 4 條，不重複今天的重點
    static func keyPoints(_ c: ClubDay, excluding focus: String? = nil) -> [String] {
        let video = (c.video?.headlines ?? [])
            .filter { h in !notIssue.contains { h.text.contains($0) } }
            .map { $0.count > 1 ? "\($0.text) ×\($0.count)" : $0.text }
        var out: [String] = []
        for p in video + (c.sim?.issues ?? []) where p != focus && !out.contains(p) {
            out.append(p)
        }
        return Array(out.prefix(4))
    }

    // MARK: - 文字

    private static func n0(_ v: Double) -> String { String(format: "%.0f", v) }

    /// 一支桿的距離摘要
    static func distanceLines(_ c: ClubDay) -> [String] {
        var lines: [String] = []
        if let s = c.sim, let carry = s.carry {
            lines.append("今天平均 Carry \(n0(carry)) 碼" + (s.total.map { "、Total \(n0($0)) 碼" } ?? "")
                         + (s.carrySpread.map { "（最遠最近差 \(n0($0)) 碼）" } ?? "") + "・模擬器實測")
        } else if let e = c.video?.estimatedCarry {
            lines.append("今天估計 Carry 約 \(n0(e.lo))–\(n0(e.hi)) 碼・影片換算（\(e.n) 支），僅供參考")
        }
        if let carry = c.history.carry, c.history.shots > (c.sim?.shots ?? 0) {
            lines.append("這支桿累積平均 Carry \(n0(carry)) 碼" + (c.history.total.map { "、Total \(n0($0)) 碼" } ?? "")
                         + "（模擬器 \(c.history.shots) 球）")
        }
        return lines
    }

    static func simLine(_ s: SimPart) -> String {
        var nums: [String] = []
        if let v = s.clubSpeed { nums.append("桿速 \(n0(v)) mph") }
        if let v = s.ballSpeed { nums.append("球速 \(n0(v)) mph") }
        if let v = s.smash { nums.append(String(format: "擊球效率 %.2f", v)) }
        return "模擬器 \(s.shots) 球" + nums.map { "・\($0)" }.joined() + (s.ballFlight.map { "・主要球路 \($0)" } ?? "")
    }

    static func videoLine(_ v: VideoPart) -> String {
        guard let t = v.tempo else { return "揮桿影片 \(v.count) 支（尚未分析）" }
        let src = t.device > 0 && t.video > 0 ? "自填設備 \(t.device) 支、影片 \(t.video) 支" : t.device > 0 ? "自填設備數據" : "影片估計"
        return String(format: "揮桿影片 %d 支・節奏 %.1f : 1（上桿 %.2f 秒／下桿 %.2f 秒，%@）", v.count, t.ratio, t.backswing, t.downswing, src)
    }

    static func headlineLine(_ v: VideoPart) -> String? {
        guard !v.headlines.isEmpty else { return nil }
        return "動作重點：" + v.headlines.prefix(3).map { $0.count > 1 ? "\($0.text) ×\($0.count)" : $0.text }.joined(separator: "；")
    }

    var summary: String {
        [videoCount > 0 ? "揮桿影片 \(videoCount) 支" : nil, simSessions > 0 ? "模擬器 \(simSessions) 場 \(simShots) 球" : nil]
            .compactMap { $0 }.joined(separator: "・")
    }

    /// 純文字版（分享到 Line、複製用）
    var text: String {
        var out = ["⛳ 練習報告 \(Self.label(day))", "", "【今日總評】"] + summary
        if let f = focus {
            out += ["", "【今天最該先改】\(f.title)（\(ClubNames.display(f.club))）"]
            if let how = f.how { out.append("下次練習：\(how)") }
        }
        for c in clubs {
            out += ["", "■ \(c.name)"]
            out += Self.distanceLines(c).map { "・\($0)" }
            if let s = c.sim { out.append("・" + Self.simLine(s)) }
            if let v = c.video { out.append("・" + Self.videoLine(v)) }
            let cmp = Self.compareItems(c)
            if let p = c.previous, !cmp.isEmpty {
                out.append("・比上次（\(Self.shortDay(p.day))）：" + cmp.map { "\($0.label) \($0.text)" }.joined(separator: "、"))
            }
            for it in c.coach {
                out.append("▸ \(it.title)（\(it.source)\(it.count > 1 ? "，\(it.count) 次" : "")）")
                if !it.evidence.isEmpty { out.append("  依據：" + it.evidence.joined(separator: "；")) }
                if !it.drill.isEmpty { out.append("  練習：" + it.drill.joined(separator: "；")) }
                if let t = it.target { out.append("  下次檢查：\(t)") }
            }
            for e in c.equipment { out.append("・器材（\(Self.equipmentLabel(e.kind))）：\(e.text)") }
        }
        if !menu.isEmpty {
            out += ["", "【下次練習菜單】"]
            for (i, m) in menu.enumerated() {
                out.append("\(i + 1). \(m.title)\(m.balls.map { "（\($0)）" } ?? "")：\(m.detail)")
            }
        }
        out += ["", "—— 高球教練 App"]
        return out.joined(separator: "\n")
    }
}
