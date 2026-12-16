import XCTest
@testable import GolfCoach

final class DailyReportTests: XCTestCase {
    private let day = Calendar.current.date(from: DateComponents(year: 2026, month: 12, day: 16, hour: 10))!
    private let earlier = Calendar.current.date(from: DateComponents(year: 2026, month: 12, day: 10, hour: 10))!

    private func sim(_ club: String, _ at: Date, _ carries: [Double]) -> SimSession {
        var s = SimSession(club: club, handedness: .right)
        s.createdAt = at
        s.shots = carries.map { c in
            var shot = SimShot()
            shot[.clubSpeed] = 100
            shot[.ballSpeed] = 145
            shot[.carry] = c
            shot[.total] = c + 20
            return shot
        }
        return s
    }

    private func video(_ club: String, _ at: Date, device: DeviceTempo? = nil) -> ShotRecord {
        var m = SwingMetrics()
        m.backswingSeconds = 0.88
        m.downswingSeconds = 0.32
        m.tempoRatio = 2.75
        m.analyzerVersion = SwingAnalyzer.version
        var s = ShotRecord(videoFileName: "x.mov", source: .camera, setup: ShotSetup())
        s.setup.club = club
        s.createdAt = at
        s.metrics = m
        s.deviceTempo = device
        return s
    }

    func testGroupsByClubWithTodayAndRunningDistance() throws {
        let sims = [sim("1 號木", day, [200, 210, 220]), sim("1 號木", earlier, [180, 190]), sim("7 號鐵", day, [150])]
        let shots = [video("1 號木", day, device: DeviceTempo(backswing: 0.89, downswing: 0.31)), video("1 號木", day), video("7 號鐵", earlier)]
        XCTAssertEqual(DailyReport.practiceDays(shots: shots, sims: sims).count, 2)

        let r = DailyReport.build(day: day, shots: shots, sims: sims)
        XCTAssertEqual(r.videoCount, 2)
        XCTAssertEqual(r.simShots, 4)
        XCTAssertEqual(r.clubs.map(\.name), ["1 號木桿", "7 號鐵桿"])
        let driver = r.clubs[0]
        XCTAssertEqual(try XCTUnwrap(driver.sim?.carry), 210, accuracy: 1e-9)
        XCTAssertEqual(driver.sim?.carrySpread, 20)
        XCTAssertEqual(try XCTUnwrap(driver.history.carry), 200, accuracy: 1e-9)
        XCTAssertEqual(driver.history.shots, 5)
        XCTAssertEqual(driver.video?.tempo?.device, 1)

        let text = r.text
        XCTAssertTrue(text.contains("■ 1 號木桿"))
        XCTAssertTrue(text.contains("今天平均 Carry 210 碼、Total 230 碼（最遠最近差 20 碼）・模擬器實測"), text)
        XCTAssertTrue(text.contains("這支桿累積平均 Carry 200 碼"))
        XCTAssertTrue(text.contains("自填設備 1 支、影片 1 支"))

        let past = DailyReport.build(day: earlier, shots: shots, sims: sims)
        XCTAssertEqual(try XCTUnwrap(past.clubs.first { $0.club == "1 號木" }?.history.carry), 185, accuracy: 1e-9)
    }

    func testLayoutHelpers() throws {
        let sims = [sim("1 號木", day, [200, 210, 220]), sim("1 號木", earlier, [180, 190]), sim("7 號鐵", day, [150])]
        let shots = [video("1 號木", day, device: DeviceTempo(backswing: 0.89, downswing: 0.31)), video("1 號木", day)]
        let r = DailyReport.build(day: day, shots: shots, sims: sims)
        XCTAssertEqual(DailyReport.dayParts(day).big, "12.16")
        XCTAssertTrue(DailyReport.dayParts(day).sub.hasPrefix("2026 年・"))
        XCTAssertEqual(DailyReport.carryDelta(r.clubs[0]), 10)
        XCTAssertNil(DailyReport.carryDelta(r.clubs[1]), "7 號鐵只有今天的球，沒有累積可比")
        XCTAssertEqual(r.clubs[0].history.clubSpeed, 100)
        XCTAssertEqual(DailyReport.tempoSource(try XCTUnwrap(r.clubs[0].video?.tempo)), "自填設備 1 支、影片量測 1 支")
        let points = DailyReport.keyPoints(r.clubs[0], excluding: r.focus?.title)
        XCTAssertLessThanOrEqual(points.count, 4)
        if let focus = r.focus?.title { XCTAssertFalse(points.contains(focus)) }
    }

    @MainActor
    func testPDFUsesTheA4Layout() throws {
        let sims = [sim("1 號木", day, [200, 210, 220]), sim("7 號鐵", day, [150])]
        let r = DailyReport.build(day: day, shots: [video("1 號木", day)], sims: sims)
        let url = try XCTUnwrap(ReportPDF.make(r))
        let data = try Data(contentsOf: url)
        XCTAssertEqual(String(decoding: data.prefix(4), as: UTF8.self), "%PDF")
        XCTAssertGreaterThan(data.count, 2000)
    }

    func testComparesWithLastPracticeAndPlansNextSession() throws {
        // 上次 1 號木：Carry 185、差 10 碼；今天 210、差 20 碼
        let sims = [sim("1 號木", day, [200, 210, 220]), sim("1 號木", earlier, [180, 190]), sim("7 號鐵", day, [150])]
        let shots = [video("1 號木", day, device: DeviceTempo(backswing: 0.89, downswing: 0.31)), video("1 號木", day), video("7 號鐵", earlier)]
        let r = DailyReport.build(day: day, shots: shots, sims: sims)
        let driver = r.clubs[0]
        XCTAssertEqual(driver.previous?.day, Calendar.current.startOfDay(for: earlier))
        let cmp = DailyReport.compareItems(driver)
        XCTAssertEqual(cmp.first { $0.label == "Carry" }, DailyReport.CompareItem(label: "Carry", text: "+25 碼", better: true))
        XCTAssertEqual(cmp.first { $0.label == "落點差距" }?.better, false)
        XCTAssertEqual(cmp.first { $0.label == "擊球效率" }?.text, "持平")
        XCTAssertTrue(DailyReport.compareItems(r.clubs[1]).isEmpty, "7 號鐵今天沒有影片，沒有可比的數字")
        XCTAssertTrue(r.summary[0].contains("今天練了 2 支桿"))
        XCTAssertTrue(r.summary.joined().contains("1 號木桿 Carry比上次 +25 碼"), r.summary.joined())
        XCTAssertEqual(r.menu.first?.title, "暖身")
        XCTAssertTrue(r.menu.last?.title.hasPrefix("測試") ?? false)
        for c in r.clubs { for it in c.coach { XCTAssertFalse(it.title.contains("正常範圍")) } }
        XCTAssertTrue(r.text.contains("【今日總評】"))
        XCTAssertTrue(r.text.contains("【下次練習菜單】"))
        XCTAssertTrue(r.text.contains("比上次（12/10）：Carry +25 碼"), r.text)
    }

    func testEverySimulatorProblemHasATarget() {
        for id in ["low-strike", "high-strike", "out-to-in", "open-face", "in-to-out", "closed-face", "low-smash", "negative-aoa", "consistency", "tempo"] {
            XCTAssertNotNil(DailyReport.simTarget(id, club: "1 號木", smash: 1.38, clubSpeed: 100), id)
        }
        XCTAssertEqual(DailyReport.simTarget("low-smash", club: "7 號鐵", smash: 1.3, clubSpeed: nil), "擊球效率從 1.30 提高到 1.33 以上")
    }
}

