import XCTest
@testable import GolfCoach

/// 練習任務與複測：與網頁版 tasks.test.ts 相同案例
@MainActor
final class PracticeTaskTests: XCTestCase {
    private let club = "7 號鐵"
    private var minute = 0

    private func date(_ day: Int, hour: Int = 9) -> Date {
        minute += 1
        return Calendar.current.date(from: DateComponents(year: 2026, month: 12, day: day, hour: hour, minute: minute % 60))!
    }

    private func day(_ d: Int) -> Date {
        DailyReport.startOfDay(Calendar.current.date(from: DateComponents(year: 2026, month: 12, day: d))!)
    }

    private func video(_ d: Int, back: Double, down: Double, club: String? = nil, angle: CameraAngle = .downTheLine) -> ShotRecord {
        var s = ShotRecord(videoFileName: "x.mov", source: .camera, setup: ShotSetup())
        s.setup.club = club ?? self.club
        s.setup.cameraAngle = angle
        s.createdAt = date(d)
        var m = SwingMetrics()
        m.backswingSeconds = back
        m.downswingSeconds = down
        s.metrics = m
        return s
    }

    private func session(_ d: Int, _ shots: [[SimField: Double]], device: String = "") -> SimSession {
        var s = SimSession(club: club, handedness: .right)
        s.createdAt = date(d)
        s.device = device
        s.shots = shots.map { values in
            var shot = SimShot()
            shot.values = values
            return shot
        }
        return s
    }

    private func coach(_ title: String, rule: String? = nil, source: String = "模擬器") -> DailyReport.CoachItem {
        DailyReport.CoachItem(title: title, ruleID: rule, source: source, severity: nil, evidence: [], drill: ["練法"], target: nil, count: 1)
    }

    func testMapsCoachItemsToMetric() {
        XCTAssertEqual(PracticeTasks.metric(for: coach("打點偏低", rule: "low-strike")), .smash)
        XCTAssertEqual(PracticeTasks.metric(for: coach("由外往內", rule: "out-to-in")), .offline)
        XCTAssertEqual(PracticeTasks.metric(for: coach("穩定度", rule: "consistency")), .carrySpread)
        XCTAssertEqual(PracticeTasks.metric(for: coach("節奏偏快", source: "影片")), .ratio)
        XCTAssertNil(PracticeTasks.metric(for: coach("站姿", source: "影片")))
    }

    func testMeasuresTempoFromThatClubsVideos() throws {
        let shots = [video(16, back: 0.9, down: 0.3), video(16, back: 0.8, down: 0.4), video(16, back: 1, down: 0.2, club: "1 號木")]
        let m = try XCTUnwrap(PracticeTasks.measure(.ratio, day: day(16), club: club, shots: shots, sims: []))
        XCTAssertEqual(m.n, 2)
        XCTAssertEqual(m.value, 2.5, accuracy: 0.001)
        XCTAssertTrue(m.conditions[0].contains("影片 2 支"))
    }

    func testMeasuresSimulatorMetrics() throws {
        let sims = [session(16, [[.carry: 150, .launchH: -3, .smash: 1.3], [.carry: 130, .launchH: 1, .smash: 1.36]])]
        XCTAssertEqual(try XCTUnwrap(PracticeTasks.measure(.offline, day: day(16), club: club, shots: [], sims: sims)).value, 2, accuracy: 0.001)
        XCTAssertEqual(try XCTUnwrap(PracticeTasks.measure(.carrySpread, day: day(16), club: club, shots: [], sims: sims)).value, 20, accuracy: 0.001)
        XCTAssertEqual(try XCTUnwrap(PracticeTasks.measure(.smash, day: day(16), club: club, shots: [], sims: sims)).value, 1.33, accuracy: 0.001)
        XCTAssertNil(PracticeTasks.measure(.aoa, day: day(16), club: club, shots: [], sims: sims))
        XCTAssertEqual(PracticeTasks.availableMetrics(day: day(16), club: club, shots: [], sims: sims), [.smash, .offline, .carrySpread, .carry])
        XCTAssertNil(PracticeTasks.measure(.carrySpread, day: day(16), club: club, shots: [], sims: [session(16, [[.carry: 150]])]))
    }

    func testTrendAndGoal() {
        XCTAssertEqual(PracticeTasks.trend(.offline, base: 4, value: 2.5), .better)
        XCTAssertEqual(PracticeTasks.trend(.smash, base: 1.3, value: 1.25), .worse)
        XCTAssertEqual(PracticeTasks.trend(.ratio, base: 2, value: 2.8), .better)
        XCTAssertEqual(PracticeTasks.trend(.ratio, base: 2.8, value: 3.2), .same)
        XCTAssertEqual(PracticeTasks.goalMet(.ratio, 3.1, club: club), true)
        XCTAssertEqual(PracticeTasks.goalMet(.offline, 2.4, club: club), false)
        XCTAssertNil(PracticeTasks.goalMet(.carry, 160, club: club))
    }

    func testBaselineFromReportDayAndRetestLaterDays() throws {
        let sims = [
            session(14, [[.carry: 140, .launchH: 6]]),
            session(16, [[.carry: 150, .launchH: -4], [.carry: 145, .launchH: 4]]),
            session(18, [[.carry: 150, .launchH: 1.5], [.carry: 148, .launchH: -1.5], [.carry: 149, .launchH: 2.5]]),
        ]
        let task = PracticeTasks.task(from: coach("出桿路徑由外往內", rule: "out-to-in"), club: club, day: day(16), shots: [], sims: sims)
        XCTAssertEqual(task.metric, .offline)
        let base = try XCTUnwrap(task.baseline)
        XCTAssertEqual(base.day, day(16))
        XCTAssertEqual(base.value, 4, accuracy: 0.001)
        XCTAssertEqual(base.n, 2)
        XCTAssertEqual(task.target, "出球方向每球平均偏離 2° 內")

        let list = PracticeTasks.attempts(task, shots: [], sims: sims)
        XCTAssertEqual(list.map(\.day), [day(18)])
        XCTAssertEqual(list[0].value, 1.833, accuracy: 0.01)
        XCTAssertEqual(list[0].trend, .better)
        XCTAssertEqual(list[0].delta, "-2.2°")
        XCTAssertEqual(list[0].met, true)
        // 只有球數不同，不算條件不同
        XCTAssertEqual(list[0].differs, [])
    }

    func testFlagsDifferentSimulatorOrAngleAndRoundsLikeDisplay() throws {
        let sims = [
            session(16, [[.smash: 1.25], [.smash: 1.23], [.smash: 1.22]], device: "A 牌"),
            session(18, [[.smash: 1.32], [.smash: 1.33]], device: "B 牌"),
        ]
        let task = PracticeTasks.task(from: coach("打點偏低", rule: "low-smash"), club: club, day: day(16), shots: [], sims: sims)
        let a = try XCTUnwrap(PracticeTasks.attempts(task, shots: [], sims: sims).first)
        XCTAssertEqual(a.delta, "+0.10")
        XCTAssertEqual(a.differs.first, "基準：模擬器 3 球（A 牌）；這次：模擬器 2 球（B 牌）")

        let videos = [video(16, back: 0.9, down: 0.3), video(18, back: 0.9, down: 0.3, angle: .faceOn)]
        let t2 = PracticeTasks.task(from: coach("節奏偏快", source: "影片"), club: club, day: day(16), shots: videos, sims: [])
        let b = try XCTUnwrap(PracticeTasks.attempts(t2, shots: videos, sims: []).first)
        XCTAssertEqual(b.delta, "持平")
        XCTAssertEqual(b.differs.count, 1)
    }

    func testStartsWithoutBaselineWhenDayHasNoData() throws {
        let task = PracticeTasks.task(metric: .aoa, club: club, day: day(16), shots: [], sims: [], now: date(16, hour: 20))
        XCTAssertNil(task.baseline)
        XCTAssertEqual(task.title, "改善入射角")
        let a = try XCTUnwrap(PracticeTasks.attempts(task, shots: [], sims: [session(17, [[.aoa: 1.2]])]).first)
        XCTAssertEqual(a.delta, "")
        XCTAssertEqual(a.met, true)
    }

    func testSameActiveAndTitles() {
        let t = PracticeTasks.task(metric: .carry, club: club, day: day(16), shots: [], sims: [])
        XCTAssertEqual(PracticeTasks.sameActive([t], club: club, title: "改善平均 Carry")?.id, t.id)
        var done = t
        done.doneAt = Date()
        XCTAssertNil(PracticeTasks.sameActive([done], club: club, title: "改善平均 Carry"))
        XCTAssertNil(PracticeTasks.sameActive([t], club: "1 號木", title: "改善平均 Carry"))
        XCTAssertEqual(PracticeTasks.title(for: .carrySpread), "改善 Carry 最遠最近差")
    }

    func testStoreKeepsDataWhenWriteFails() throws {
        struct DiskFull: Error {}
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("TaskStoreTests-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: dir) }

        let store = TaskStore(directory: dir)
        let t = PracticeTasks.task(metric: .carry, club: club, day: day(16), shots: [], sims: [])
        try store.trySave(t)
        XCTAssertEqual(TaskStore(directory: dir).tasks.map(\.id), [t.id])

        store.write = { _, _ in throw DiskFull() }
        var changed = t
        changed.doneAt = Date()
        store.save(changed)
        XCTAssertNotNil(store.saveError)
        XCTAssertNil(store.tasks[0].doneAt)
        store.delete(t.id)
        XCTAssertEqual(store.tasks.count, 1)
    }
}
