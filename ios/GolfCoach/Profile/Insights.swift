import Foundation

/// App 從數據看到的球友（第三層）：各桿統計、節奏、自述與數據的比對
struct Insights {
    struct Club: Identifiable {
        var club: String
        var sessions: Int
        var shots: Int
        var clubSpeed: Double?
        var smash: Double?
        var smashSD: Double?
        var carry: Double?
        var total: Double?
        /// 出球方向的標準差（度）
        var launchHSD: Double?
        /// 最常見的球路與佔比
        var dominantFlight: (name: String, share: Double)?
        var id: String { club }
    }

    struct TempoSummary {
        var videos: Int
        var backswing: Double
        var downswing: Double
        var ratio: Double { backswing / downswing }
    }

    /// 樣本少於這個球數時，不做比對
    static let minShotsForComparison = 5

    var totalShots: Int
    var clubs: [Club]
    var tempo: TempoSummary?
    var comparisons: [String]

    private struct Tagged {
        var shot: SimShot
        var club: String
        var handedness: Handedness
    }

    /// 依慣用手，判斷這一球有沒有出現某種失誤；資料不夠判斷時回傳 nil
    private static func occurred(_ miss: PlayerProfile.Miss, _ t: Tagged) -> Bool? {
        let s = t.shot
        let p: Double = t.handedness == .right ? -1 : 1
        switch miss {
        case .pull: return s[.launchH].map { $0 * p > 2 }
        case .push: return s[.launchH].map { $0 * p < -2 }
        case .slice: return s[.spinAxis].map { $0 * -p > 2 }
        case .hook: return s[.spinAxis].map { $0 * -p < -2 }
        case .low, .high:
            guard let v = s[.launchV], let r = SimRanges.ideal(.launchV, club: t.club, clubSpeed: s[.clubSpeed]),
                  let lo = r.min, let hi = r.max else { return nil }
            return miss == .low ? v < lo : v > hi
        case .thin, .fat:
            return nil // 打薄、打厚從模擬器數字看不準，不比對
        }
    }

    /// 「200–220 碼」→ (200, 220)；「180 碼以下」→ (0, 180)；「260 碼以上」→ (260, 400)
    static func parseCarryRange(_ text: String) -> (Double, Double)? {
        let nums = text.split(whereSeparator: { !$0.isNumber }).compactMap { Double($0) }
        guard let first = nums.first else { return nil }
        if nums.count >= 2 { return (first, nums[1]) }
        if text.contains("以下") { return (0, first) }
        if text.contains("以上") { return (first, 400) }
        return nil
    }

    static func compute(sessions: [SimSession], videos: [ShotRecord], profile: PlayerProfile?) -> Insights {
        let tagged = sessions.flatMap { s in s.activeShots.map { Tagged(shot: $0, club: s.club, handedness: s.handedness) } }

        var clubNames: [String] = []
        for t in tagged where !clubNames.contains(t.club) { clubNames.append(t.club) }
        var clubs: [Club] = clubNames.map { club in
            let group = tagged.filter { $0.club == club }
            let shots = group.map(\.shot)
            let flights = group.compactMap {
                SimDiagnose.classifyBallFlight(launchH: $0.shot[.launchH], spinAxis: $0.shot[.spinAxis], handedness: $0.handedness)
            }
            var dominant: (name: String, share: Double)?
            if !flights.isEmpty {
                var counts: [String: Int] = [:]
                for f in flights { counts[f, default: 0] += 1 }
                // 次數相同時取先出現的
                var best = flights[0]
                for f in flights where counts[f, default: 0] > counts[best, default: 0] { best = f }
                dominant = (best, Double(counts[best, default: 0]) / Double(flights.count))
            }
            return Club(
                club: club,
                sessions: sessions.filter { $0.club == club && !$0.activeShots.isEmpty }.count,
                shots: shots.count,
                clubSpeed: SimMath.average(shots, .clubSpeed),
                smash: SimMath.average(shots, .smash),
                smashSD: SimMath.standardDeviation(SimMath.numbers(shots, .smash)),
                carry: SimMath.average(shots, .carry),
                total: SimMath.average(shots, .total),
                launchHSD: SimMath.standardDeviation(SimMath.numbers(shots, .launchH)),
                dominantFlight: dominant
            )
        }
        // 一號木在前，其餘樣本多的排前面
        clubs.sort { a, b in
            let da = SimMath.isDriver(a.club), db = SimMath.isDriver(b.club)
            return da != db ? da : a.shots > b.shots
        }

        let timed = videos.compactMap { v -> (Double, Double)? in
            guard let b = v.metrics?.backswingSeconds, let d = v.metrics?.downswingSeconds, b > 0, d > 0 else { return nil }
            return (b, d)
        }
        let tempo = timed.isEmpty ? nil : TempoSummary(
            videos: timed.count,
            backswing: timed.map(\.0).reduce(0, +) / Double(timed.count),
            downswing: timed.map(\.1).reduce(0, +) / Double(timed.count)
        )

        var comparisons: [String] = []
        if let profile, profile.isFilled, !tagged.isEmpty {
            func percent(_ n: Double) -> String { "\(Int((n * 100).rounded()))%" }
            for miss in PlayerProfile.Miss.allCases {
                let results = tagged.compactMap { occurred(miss, $0) }
                guard results.count >= minShotsForComparison else { continue }
                let share = Double(results.filter { $0 }.count) / Double(results.count)
                let claimed = profile.misses.contains(miss)
                if claimed, share < 0.25 {
                    comparisons.append("你認為常「\(miss.label)」，但 \(results.count) 球裡只有 \(percent(share)) 是這樣")
                } else if !claimed, share >= 0.5 {
                    comparisons.append("你沒有選「\(miss.label)」，但 \(results.count) 球裡有 \(percent(share)) 是這樣")
                } else if claimed, share >= 0.5 {
                    comparisons.append("「\(miss.label)」和數據一致（\(percent(share)) 的球）")
                }
            }
            // 「右曲」常常其實是起球就偏左：點出路徑問題
            let pullFade = tagged.filter { occurred(.pull, $0) == true && occurred(.slice, $0) == true }.count
            if profile.misses.contains(.slice), tagged.count >= minShotsForComparison, Double(pullFade) / Double(tagged.count) >= 0.4 {
                comparisons.append("你說的右曲，多數是「起球就偏左、再往右曲」（Pull Fade），主因在路徑由外向內，不只是桿面打開")
            }
            if let driver = clubs.first(where: { SimMath.isDriver($0.club) }), let carry = driver.carry,
               let claimed = parseCarryRange(profile.driverCarry), driver.shots >= minShotsForComparison {
                if carry < claimed.0 - 10 {
                    comparisons.append("一號木你估 \(profile.driverCarry)，模擬器平均飛行距離 \(Int(carry.rounded())) 碼，比預估短")
                } else if carry > claimed.1 + 10 {
                    comparisons.append("一號木你估 \(profile.driverCarry)，模擬器平均飛行距離 \(Int(carry.rounded())) 碼，比預估遠")
                }
            }
        }
        return Insights(totalShots: tagged.count, clubs: clubs, tempo: tempo, comparisons: comparisons)
    }

    /// 給 AI 的數據側寫摘要
    var lines: [String] {
        if totalShots == 0 && tempo == nil { return ["（還沒有累積數據）"] }
        var out = clubs.map { c -> String in
            var parts = ["\(c.shots) 球"]
            if let v = c.clubSpeed { parts.append(String(format: "桿速 %.0f mph", v)) }
            if let v = c.smash { parts.append(String(format: "Smash %.2f", v) + (c.smashSD.map { String(format: "±%.2f", $0) } ?? "")) }
            if let v = c.carry { parts.append(String(format: "Carry %.0f 碼", v)) }
            if let v = c.launchHSD { parts.append(String(format: "出球方向散佈 ±%.1f°", v)) }
            if let d = c.dominantFlight { parts.append("最常見球路 \(d.name)（\(Int((d.share * 100).rounded()))%）") }
            return "\(c.club)：\(parts.joined(separator: "、"))"
        }
        if let t = tempo {
            out.append(String(format: "揮桿節奏（%d 支影片平均）：上桿 %.2f 秒／下桿 %.2f 秒，%.2f : 1", t.videos, t.backswing, t.downswing, t.ratio))
        }
        out += comparisons.map { "自述對照：\($0)" }
        return out
    }
}

/// 交給 AI 教練的球友背景：自述＋累積數據側寫
struct PlayerBackground {
    var profile: [String]
    var insights: [String]

    static func current(profile: PlayerProfile?, sims: [SimSession], videos: [ShotRecord]) -> PlayerBackground {
        PlayerBackground(
            profile: profile?.lines ?? ["（未填寫球友檔案）"],
            insights: Insights.compute(sessions: sims, videos: videos, profile: profile).lines
        )
    }
}
