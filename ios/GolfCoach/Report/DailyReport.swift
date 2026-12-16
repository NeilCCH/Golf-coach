import Foundation

/// 每日練習報告：依球桿整理當天的模擬器和揮桿影片，含今天與累積的平均距離。
/// 邏輯與網頁版 web/src/report/daily.ts 相同。
struct DailyReport: Equatable {
    struct Distance: Equatable {
        var carry: Double?
        var total: Double?
        /// 有 Carry 的球數
        var shots: Int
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

    struct ClubDay: Equatable, Identifiable {
        var club: String
        var name: String
        var sim: SimPart?
        var video: VideoPart?
        /// 這支桿累積到這一天的模擬器平均距離（含這一天）
        var history: Distance
        var id: String { club }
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

    private static func distance(_ shots: [SimShot]) -> Distance {
        Distance(carry: SimMath.average(shots, .carry), total: SimMath.average(shots, .total), shots: shots.filter { $0[.carry] != nil }.count)
    }

    static func build(day: Date, shots allShots: [ShotRecord], sims allSims: [SimSession], profileDriverCarry: String? = nil) -> DailyReport {
        let start = startOfDay(day)
        guard let end = Calendar.current.date(byAdding: .day, value: 1, to: start) else {
            return DailyReport(day: start, videoCount: 0, simSessions: 0, simShots: 0, clubs: [])
        }
        let inDay = { (d: Date) in d >= start && d < end }
        let shots = allShots.filter { inDay($0.createdAt) }
        let sims = allSims.filter { inDay($0.createdAt) && !$0.activeShots.isEmpty }
        let order = { (c: String) in ShotSetup.clubs.firstIndex(of: c) ?? ShotSetup.clubs.count }
        let clubs = Set(shots.map(\.setup.club) + sims.map(\.club)).sorted { (order($0), $0) < (order($1), $1) }

        var focus: Focus?
        var focusWeight = 0

        let clubDays = clubs.map { club -> ClubDay in
            var out = ClubDay(club: club, name: ClubNames.display(club), sim: nil, video: nil,
                              history: distance(allSims.filter { $0.club == club && $0.createdAt < end }.flatMap(\.activeShots)))

            let clubSims = sims.filter { $0.club == club }
            if !clubSims.isEmpty {
                let simShots = clubSims.flatMap(\.activeShots)
                let analyses = clubSims.map { SimDiagnose.analyze($0) }
                var issueCount: [String: (n: Int, high: Bool, advice: String?, first: Int)] = [:]
                var seen = 0
                for a in analyses {
                    for d in a.diagnoses {
                        var e = issueCount[d.title] ?? (n: 0, high: false, advice: d.advice.first, first: seen)
                        e.n += 1
                        e.high = e.high || d.severity == .high
                        issueCount[d.title] = e
                        seen += 1
                    }
                }
                let issues = issueCount.sorted {
                    ($0.value.high ? 0 : 1, -$0.value.n, $0.value.first) < ($1.value.high ? 0 : 1, -$1.value.n, $1.value.first)
                }
                out.sim = SimPart(
                    sessions: clubSims.count, shots: simShots.count,
                    clubSpeed: SimMath.average(simShots, .clubSpeed), ballSpeed: SimMath.average(simShots, .ballSpeed),
                    smash: SimMath.average(simShots, .smash), carry: SimMath.average(simShots, .carry),
                    carrySpread: SimMath.spread(simShots, .carry), total: SimMath.average(simShots, .total),
                    ballFlight: analyses.compactMap(\.ballFlight).first,
                    issues: issues.prefix(3).map(\.key)
                )
                if let top = issues.first {
                    let weight = (top.value.high ? 1000 : 500) + simShots.count
                    if weight > focusWeight {
                        focusWeight = weight
                        focus = Focus(club: club, title: top.key, how: top.value.advice)
                    }
                }
            }

            let clubVideos = shots.filter { $0.setup.club == club }
            if !clubVideos.isEmpty {
                let tempos = clubVideos.compactMap { TempoCorrection.effective($0, videos: allShots) }
                var headlineCount: [String: (n: Int, drill: String, first: Int)] = [:]
                var estimates: [SpeedEstimator.Range] = []
                for (i, s) in clubVideos.enumerated() {
                    guard let m = s.metrics else { continue }
                    let headline: String, drill: String
                    if let c = s.coach {
                        headline = c.headline
                        drill = c.drill
                    } else {
                        let tempo = TempoCorrection.effective(s, videos: allShots)
                        let f = RuleCoach.feedback(setup: s.setup, metrics: TempoCorrection.coachMetrics(m, tempo), simLink: s.simLink)
                        headline = f.headline
                        drill = f.drill
                    }
                    var e = headlineCount[headline] ?? (n: 0, drill: drill, first: i)
                    e.n += 1
                    headlineCount[headline] = e
                    if let c = SpeedEstimator.estimate(for: s, videos: allShots, sims: allSims, profileDriverCarry: profileDriverCarry)?.carry {
                        estimates.append(c)
                    }
                }
                let headlines = headlineCount.sorted { ($1.value.n, $0.value.first) < ($0.value.n, $1.value.first) }
                let n = Double(tempos.count)
                out.video = VideoPart(
                    count: clubVideos.count,
                    tempo: tempos.isEmpty ? nil : TempoPart(
                        backswing: tempos.map(\.backswing).reduce(0, +) / n,
                        downswing: tempos.map(\.downswing).reduce(0, +) / n,
                        ratio: tempos.map(\.backswing).reduce(0, +) / tempos.map(\.downswing).reduce(0, +),
                        device: tempos.filter { $0.source == .device }.count,
                        video: tempos.filter { $0.source != .device }.count
                    ),
                    estimatedCarry: estimates.isEmpty ? nil : (
                        lo: estimates.map(\.lo).reduce(0, +) / Double(estimates.count),
                        hi: estimates.map(\.hi).reduce(0, +) / Double(estimates.count),
                        n: estimates.count
                    ),
                    headlines: headlines.map { Headline(text: $0.key, count: $0.value.n) }
                )
                if let top = headlines.first(where: { h in !notIssue.contains { h.key.contains($0) } }) {
                    let weight = 100 * top.value.n + clubVideos.count
                    if weight > focusWeight {
                        focusWeight = weight
                        focus = Focus(club: club, title: top.key, how: top.value.drill)
                    }
                }
            }
            return out
        }

        return DailyReport(day: start, videoCount: shots.count, simSessions: sims.count,
                           simShots: sims.flatMap(\.activeShots).count, clubs: clubDays, focus: focus)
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
        let nums = [s.clubSpeed.map { "桿速 \(n0($0)) mph" }, s.ballSpeed.map { "球速 \(n0($0)) mph" }, s.smash.map { String(format: "Smash %.2f", $0) }]
            .compactMap { $0 }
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

    /// 純文字版（分享到 Line、複製、存 PDF 用）
    var text: String {
        var out = ["⛳ 練習報告 \(Self.label(day))", "\(summary)｜球桿：\(clubs.map(\.name).joined(separator: "、"))"]
        if let f = focus {
            out += ["", "【今天最該先改】\(f.title)（\(ClubNames.display(f.club))）"]
            if let how = f.how { out.append("下次練習：\(how)") }
        }
        for c in clubs {
            out += ["", "■ \(c.name)"]
            out += Self.distanceLines(c).map { "・\($0)" }
            if let s = c.sim {
                out.append("・" + Self.simLine(s))
                if !s.issues.isEmpty { out.append("・模擬器看到的問題：" + s.issues.joined(separator: "；")) }
            }
            if let v = c.video {
                out.append("・" + Self.videoLine(v))
                if let h = Self.headlineLine(v) { out.append("・" + h) }
            }
        }
        out += ["", "—— 高球教練 App"]
        return out.joined(separator: "\n")
    }
}
