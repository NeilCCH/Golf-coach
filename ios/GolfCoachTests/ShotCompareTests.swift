import XCTest
@testable import GolfCoach

/// 兩球並排：與網頁版 compare.test.ts 相同案例
final class ShotCompareTests: XCTestCase {
    private func shot(phases: [ShotCompare.AlignPoint: Double] = [.address: 0.5, .top: 1.4, .impact: 1.7],
                      fps: Double? = 60, speed: PlaybackSpeed = .realTime) -> ShotRecord {
        var s = ShotRecord(videoFileName: "x.mov", source: .camera, setup: ShotSetup(), recordedFrameRate: fps)
        s.createdAt = Calendar.current.date(from: DateComponents(year: 2026, month: 12, day: 16, hour: 9))!
        s.playbackSpeed = speed
        var m = SwingMetrics()
        m.phases.address = phases[.address]
        m.phases.top = phases[.top]
        m.phases.impact = phases[.impact]
        s.metrics = m
        return s
    }

    func testSameMomentMapsToEachVideo() {
        let a = ShotCompare.Side(anchor: 1.7, duration: 3, scale: 1)
        let b = ShotCompare.Side(anchor: 2.4, duration: 4, scale: 1)
        XCTAssertEqual(ShotCompare.videoTime(a, 0), 1.7)
        XCTAssertEqual(ShotCompare.videoTime(b, 0), 2.4)
        XCTAssertEqual(ShotCompare.videoTime(a, -0.3), 1.4, accuracy: 1e-9)
        XCTAssertEqual(ShotCompare.videoTime(b, -0.3), 2.1, accuracy: 1e-9)
        XCTAssertEqual(ShotCompare.alignedTime(b, 2.1), -0.3, accuracy: 1e-9)
    }

    func testSlowedFileUsesRealTime() {
        let slow = ShotCompare.Side(anchor: 6, duration: 12, scale: 0.25)
        XCTAssertEqual(ShotCompare.videoTime(slow, 0.1), 6.4, accuracy: 1e-9)
        XCTAssertEqual(ShotCompare.alignedTime(slow, 6.4), 0.1, accuracy: 1e-9)
        XCTAssertEqual(ShotCompare.playbackRate(0.25, slow), 1)
        XCTAssertEqual(ShotCompare.playbackRate(0.01, ShotCompare.Side(anchor: 0, duration: 1, scale: 1)), 0.0625)
    }

    func testRangeWhereBothHaveFrames() {
        let a = ShotCompare.Side(anchor: 1.7, duration: 3, scale: 1)
        let b = ShotCompare.Side(anchor: 0.8, duration: 4, scale: 1)
        let r = ShotCompare.syncRange(a, b)
        XCTAssertEqual(r.min, -0.8, accuracy: 1e-9)
        XCTAssertEqual(r.max, 1.3, accuracy: 1e-9)
        XCTAssertEqual(ShotCompare.clamp(5, r), 1.3, accuracy: 1e-9)
        XCTAssertEqual(ShotCompare.clamp(-5, r), -0.8, accuracy: 1e-9)
    }

    func testAlignmentPoints() {
        let a = shot()
        let b = shot(phases: [.top: 1.2])
        XCTAssertEqual(ShotCompare.availablePoints(a, b), [.top, .manual])
        XCTAssertEqual(ShotCompare.defaultPoint(a, b), .top)
        XCTAssertEqual(ShotCompare.defaultPoint(a, shot()), .impact)
        XCTAssertEqual(ShotCompare.defaultPoint(a, shot(phases: [:])), .manual)
    }

    func testFrameStepAndLabel() {
        XCTAssertEqual(ShotCompare.frameStep(shot(), shot(fps: 240)), 1.0 / 240, accuracy: 1e-9)
        XCTAssertEqual(ShotCompare.frameStep(shot(), shot(fps: 30, speed: .slow4x)), 1.0 / 120, accuracy: 1e-9)
        XCTAssertEqual(ShotCompare.timeLabel(0, .impact), "擊球")
        XCTAssertEqual(ShotCompare.timeLabel(-0.32, .impact), "擊球前 0.32 秒")
        XCTAssertEqual(ShotCompare.timeLabel(0.1, .manual), "對齊點後 0.10 秒")
    }

    func testConditionDiffs() {
        let a = shot()
        var b = shot(fps: 240)
        b.createdAt = Calendar.current.date(from: DateComponents(year: 2026, month: 12, day: 10, hour: 9))!
        b.setup.cameraAngle = .faceOn
        b.setup.goal = "擊球距離"
        let d = ShotCompare.conditionDiffs(a, b)
        XCTAssertTrue(d.contains("日期：A 2026-12-16、B 2026-12-10"))
        XCTAssertTrue(d.contains("機位：A 後方（沿目標線）、B 正面"))
        XCTAssertTrue(d.contains("練習目標：A 出球方向、B 擊球距離"))
        XCTAssertTrue(d.contains("錄影格數：A 60 fps、B 240 fps"))
        XCTAssertFalse(d.contains { $0.hasPrefix("球桿") })
        XCTAssertEqual(ShotCompare.conditionDiffs(a, shot()), [])
    }

    func testRowsWithDifference() {
        var a = shot()
        a.simLink = SimLink(values: [.ballSpeed: 112, .spinAxis: 6, .launchH: -2.5])
        var b = shot()
        b.simLink = SimLink(values: [.ballSpeed: 115.5, .spinAxis: -4], shotType: "Draw")
        var ballA = FiveBall.Ball(shot: a)
        ballA.ratio = 3.0
        ballA.clubSpeed = 84
        ballA.speedMeasured = true
        ballA.carry = 148
        ballA.launchH = -2.5
        var ballB = FiveBall.Ball(shot: b)
        ballB.ratio = 2.6
        ballB.clubSpeed = 84
        ballB.speedMeasured = true
        ballB.carry = 155
        ballB.launchH = 1
        let rows = ShotCompare.rows(
            ShotCompare.SideData(ball: ballA, tempo: TempoCorrection.Effective(backswing: 0.9, downswing: 0.3, ratio: 3, source: .video)),
            ShotCompare.SideData(ball: ballB, tempo: TempoCorrection.Effective(backswing: 0.78, downswing: 0.3, ratio: 2.6, source: .video))
        )
        func row(_ label: String) -> ShotCompare.Row? { rows.first { $0.label == label } }
        XCTAssertEqual(row("上桿"), ShotCompare.Row(label: "上桿", a: "0.90 秒", b: "0.78 秒", diff: "-0.12 秒"))
        XCTAssertEqual(row("下桿")?.diff, "相同")
        XCTAssertEqual(row("節奏"), ShotCompare.Row(label: "節奏", a: "3.0 : 1", b: "2.6 : 1", diff: "-0.4"))
        XCTAssertEqual(row("桿頭速度")?.diff, "相同")
        XCTAssertEqual(row("球速")?.diff, "+3.5 mph")
        XCTAssertEqual(row("Carry")?.diff, "+7 碼")
        XCTAssertEqual(row("出球方向")?.a, "2.5° L")
        XCTAssertEqual(row("出球方向")?.b, "1.0° R")
        XCTAssertEqual(row("出球方向")?.diff, "+3.5°")
        XCTAssertEqual(row("球路"), ShotCompare.Row(label: "球路", a: "Pull Fade", b: "Draw", diff: nil))
    }

    func testRowsWithOneSideMissing() {
        let a = shot()
        let b = shot()
        var ballA = FiveBall.Ball(shot: a)
        ballA.ratio = 3
        ballA.clubSpeed = 80
        var ballB = FiveBall.Ball(shot: b)
        ballB.ratio = 2.9
        let rows = ShotCompare.rows(ShotCompare.SideData(ball: ballA, tempo: nil), ShotCompare.SideData(ball: ballB, tempo: nil))
        XCTAssertEqual(rows.first { $0.label == "桿頭速度（含影片估計）" }, ShotCompare.Row(label: "桿頭速度（含影片估計）", a: "80 mph", b: "—", diff: nil))
        XCTAssertFalse(rows.contains { $0.label == "Carry" || $0.label == "球路" })
    }
}
