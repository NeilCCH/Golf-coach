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
}

