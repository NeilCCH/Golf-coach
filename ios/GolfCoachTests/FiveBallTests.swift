import XCTest
@testable import GolfCoach

/// 五球練習選球：與網頁版 fiveBall.test.ts 相同案例（1、4、5、超過 5 球）
final class FiveBallTests: XCTestCase {
    private var minute = 0

    private func shot(analyzed: Bool = true, club: String = "7 號鐵", day: Int = 16) -> ShotRecord {
        minute += 1
        var s = ShotRecord(videoFileName: "x.mov", source: .camera, setup: ShotSetup())
        s.setup.club = club
        s.createdAt = Calendar.current.date(from: DateComponents(year: 2026, month: 12, day: day, hour: 9, minute: minute))!
        if analyzed {
            var m = SwingMetrics()
            m.phases.top = 1
            m.phases.impact = 1.3
            s.metrics = m
        }
        return s
    }

    private func ball(ratio: Double? = nil, speed: Double? = nil, measured: Bool = false, carry: Double? = nil, launchH: Double? = nil) -> FiveBall.Ball {
        var b = FiveBall.Ball(shot: shot())
        b.ratio = ratio
        b.clubSpeed = speed
        b.speedMeasured = measured
        b.carry = carry
        b.launchH = launchH
        return b
    }

    private func reasons(_ picks: [FiveBall.Pick], _ b: FiveBall.Ball) -> [String] {
        picks.first { $0.id == b.id }?.reasons.map(\.text) ?? []
    }

    func testGroupsByDayAndClub() {
        let a = shot()
        let b = shot(club: "1 號木")
        let c = shot(day: 15)
        let groups = FiveBall.groups([a, b, c])
        XCTAssertEqual(groups.count, 3)
        XCTAssertEqual(groups.last?.shots.map(\.id), [c.id])
        XCTAssertEqual(FiveBall.group([a, b, c], day: a.createdAt, club: "7 號鐵").shots.map(\.id), [a.id])
    }

    func testOneUsableBall() {
        let balls = [ball(ratio: 3), FiveBall.Ball(shot: shot(analyzed: false))]
        let picks = FiveBall.recommend(balls)
        XCTAssertEqual(picks.map(\.id), [balls[0].id])
        XCTAssertTrue(picks[0].reasons[0].text.contains("只有這一球"))
        XCTAssertTrue(FiveBall.sampleNote(.recommend, picks, usableCount: 1).contains("只有 1 球可分析"))
        XCTAssertEqual(FiveBall.stats(balls)[0], "這組共 2 支影片，可分析 1 球（1 支尚未分析或沒有揮桿數據）")
    }

    func testFourBallsAllListedWithVideoReasons() {
        let balls = [ball(ratio: 3.0), ball(ratio: 2.4), ball(ratio: 3.4), ball(ratio: 3.1)]
        let picks = FiveBall.recommend(balls)
        XCTAssertEqual(picks.count, 4)
        XCTAssertEqual(Set(picks.map(\.id)).count, 4)
        XCTAssertTrue(reasons(picks, balls[0]).contains("節奏最接近 3 : 1"))
        XCTAssertTrue(reasons(picks, balls[1]).contains("節奏和這組差最多"))
        let tempoReasons = picks.flatMap(\.reasons).filter { $0.text.hasPrefix("節奏") }
        XCTAssertTrue(tempoReasons.allSatisfy { $0.source == "影片觀察" })
    }

    func testFiveBallsExactlyFive() {
        let ratios = [3.0, 2.2, 3.6, 2.9, 3.2]
        var balls: [FiveBall.Ball] = []
        for (i, r) in ratios.enumerated() { balls.append(ball(ratio: r, speed: 80 + Double(i))) }
        let picks = FiveBall.recommend(balls)
        XCTAssertEqual(picks.count, 5)
        XCTAssertEqual(Set(picks.map(\.id)).count, 5)
        XCTAssertEqual(picks.flatMap(\.reasons).first { $0.text == "桿頭速度最快" }?.source, "影片估計")
    }

    func testMoreThanFiveUsesSimulatorReasons() {
        let launch = [0.5, -7, 3, -2, 1.5, 6, -1, 2.5]
        let carry = [150.0, 132, 148, 151, 155, 140, 149, 147]
        var balls: [FiveBall.Ball] = []
        for i in 0..<launch.count {
            balls.append(ball(ratio: 3, speed: 85 + Double(i), measured: true, carry: carry[i], launchH: launch[i]))
        }
        let picks = FiveBall.recommend(balls)
        XCTAssertEqual(picks.count, FiveBall.maxPick)
        XCTAssertTrue(reasons(picks, balls[0]).contains("出球方向最正"))
        XCTAssertTrue(reasons(picks, balls[1]).contains("出球方向偏差最明顯"))
        XCTAssertTrue(reasons(picks, balls[4]).contains("飛得最遠"))
        XCTAssertTrue(reasons(picks, balls[7]).contains("桿頭速度最快"))
        XCTAssertEqual(picks.flatMap(\.reasons).first { $0.text == "桿頭速度最快" }?.source, "模擬器數據")
    }

    func testRandomPickIsDistinctAndUsableOnly() {
        var balls: [FiveBall.Ball] = []
        for _ in 0..<8 { balls.append(ball(ratio: 3)) }
        let raw = FiveBall.Ball(shot: shot(analyzed: false))
        balls.append(raw)
        let seq = [0.1, 0.9, 0.4, 0.7, 0.2, 0.5, 0.3, 0.8]
        var i = 0
        let picks = FiveBall.randomPick(balls) {
            defer { i += 1 }
            return seq[i % seq.count]
        }
        XCTAssertEqual(picks.count, 5)
        XCTAssertEqual(Set(picks.map(\.id)).count, 5)
        XCTAssertFalse(picks.map(\.id).contains(raw.id))
        XCTAssertTrue(picks.allSatisfy { $0.reasons[0].source == "隨機" })
        XCTAssertEqual(FiveBall.randomPick(Array(balls.prefix(3))).count, 3)
    }

    func testReplaceAndNote() {
        var balls: [FiveBall.Ball] = []
        for k in 0..<7 { balls.append(ball(ratio: 2.5 + Double(k) * 0.2)) }
        let picks = FiveBall.recommend(balls)
        guard let out = balls.first(where: { b in !picks.contains { $0.id == b.id } }) else { return XCTFail("應該有沒被挑的球") }
        let next = FiveBall.replace(picks, picks[2].id, with: out.id)
        XCTAssertEqual(next[2].id, out.id)
        XCTAssertEqual(next[2].reasons[0].text, "你換上的球")
        XCTAssertEqual(next.count, picks.count)
        XCTAssertEqual(FiveBall.replace(next, next[0].id, with: next[1].id), next)
        XCTAssertTrue(FiveBall.sampleNote(.recommend, next, usableCount: 7).contains("其中 1 球是你換的"))
    }

    func testManualStopsAtFive() {
        var balls: [FiveBall.Ball] = []
        for _ in 0..<6 { balls.append(ball(ratio: 3)) }
        var picks: [FiveBall.Pick] = []
        for b in balls { picks = FiveBall.toggle(picks, b.id) }
        XCTAssertEqual(picks.count, 5)
        picks = FiveBall.toggle(picks, balls[0].id)
        XCTAssertFalse(picks.contains { $0.id == balls[0].id })
    }

    func testSavedChoiceDropsMissingBalls() {
        let balls = [ball(ratio: 3), ball(ratio: 2.8)]
        let saved = [FiveBall.Pick(id: balls[0].id, reasons: []), FiveBall.Pick(id: UUID(), reasons: []), FiveBall.Pick(id: balls[0].id, reasons: [])]
        XCTAssertEqual(FiveBall.valid(saved, balls).map(\.id), [balls[0].id])
    }

    func testSaveAndLoad() throws {
        let defaults = try XCTUnwrap(UserDefaults(suiteName: "FiveBallTests-\(UUID().uuidString)"))
        let day = Date()
        let value = FiveBall.Saved(mode: .random, picks: [FiveBall.Pick(id: UUID(), reasons: [FiveBall.Reason(text: "隨機抽中", source: "隨機")])])
        FiveBall.save(value, day: day, club: "7 號鐵", defaults: defaults)
        XCTAssertEqual(FiveBall.load(day: day, club: "7 號鐵", defaults: defaults), value)
        XCTAssertNil(FiveBall.load(day: day, club: "1 號木", defaults: defaults))
        FiveBall.save(nil, day: day, club: "7 號鐵", defaults: defaults)
        XCTAssertNil(FiveBall.load(day: day, club: "7 號鐵", defaults: defaults))
    }

    func testGroupStatsNameTheDenominator() {
        let balls: [FiveBall.Ball] = [
            ball(ratio: 3.0, speed: 86, measured: true, carry: 150, launchH: 4),
            ball(ratio: 2.6, speed: 84, measured: true, carry: 140, launchH: 5),
            ball(ratio: 3.2, launchH: -1),
            ball(ratio: 2.8, speed: 80),
            ball(ratio: 3.4),
            ball(ratio: 3.0, launchH: 3.5),
            FiveBall.Ball(shot: shot(analyzed: false)),
        ]
        let s = FiveBall.stats(balls)
        XCTAssertEqual(s[0], "這組共 7 支影片，可分析 6 球（1 支尚未分析或沒有揮桿數據）")
        XCTAssertTrue(s.contains("有節奏數據的 6 球：平均 3.0 : 1（2.6–3.4）"))
        XCTAssertTrue(s.contains("有桿頭速度的 3 球：平均 83 mph（2 球實測、1 球影片估計）"))
        XCTAssertTrue(s.contains("有模擬器 Carry 的 2 球：平均 145 碼，最遠和最近差 10 碼"))
        XCTAssertTrue(s.contains("有出球方向數據的 4 球中，3 球偏右、1 球大致正（左右 2° 內）"))
    }

    func testNoUsableBall() {
        let balls = [FiveBall.Ball(shot: shot(analyzed: false))]
        XCTAssertTrue(FiveBall.recommend(balls).isEmpty)
        XCTAssertTrue(FiveBall.randomPick(balls).isEmpty)
        XCTAssertEqual(FiveBall.sampleNote(.recommend, [], usableCount: 0), "這組還沒有可以分析的球。")
    }
}
