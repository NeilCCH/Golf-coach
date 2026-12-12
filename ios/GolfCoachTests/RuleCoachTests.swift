import XCTest
@testable import GolfCoach

final class RuleCoachTests: XCTestCase {
    private var good: SwingMetrics {
        var m = SwingMetrics()
        m.phases = SwingPhaseTimes(address: 0, takeaway: 0.5, top: 1.4, impact: 1.7, finish: 2.3)
        m.backswingSeconds = 0.9
        m.downswingSeconds = 0.3
        m.tempoRatio = 3
        m.torsoTiltAddress = 35
        m.torsoTiltTop = 36
        m.torsoTiltImpact = 33
        m.headShiftX = 0.05
        m.headShiftY = 0.02
        m.hipShiftX = 0.02
        m.hipShiftY = 0
        m.validFrameRatio = 0.95
        m.analyzedFrameCount = 170
        return m
    }
    private let dtl = ShotSetup(club: "7 號鐵", handedness: .right, cameraAngle: .downTheLine, goal: "")
    private let faceOn = ShotSetup(club: "7 號鐵", handedness: .right, cameraAngle: .faceOn, goal: "")

    func testInRange() {
        let f = RuleCoach.feedback(setup: dtl, metrics: good)
        XCTAssertTrue(f.headline.contains("正常範圍"))
        XCTAssertEqual(f.dataGaps, ["桿面角", "桿頭路徑", "擊球點"])
    }

    func testReshoot() {
        var m = good
        m.phases.impact = nil
        m.issues = ["上桿頂點之後影片就結束了，找不到擊球畫格。"]
        let f = RuleCoach.feedback(setup: dtl, metrics: m)
        XCTAssertTrue(f.needsReshoot)
        XCTAssertEqual(f.confidence, "low")
    }

    func testRushedTempoFirst() {
        var m = good
        m.tempoRatio = 2
        m.headShiftY = 0.2
        let f = RuleCoach.feedback(setup: dtl, metrics: m)
        XCTAssertTrue(f.headline.contains("太急"))
        XCTAssertTrue(f.evidence.contains { $0.contains("頭部抬高") })
    }

    func testEarlyExtensionOnlyFromBehind() {
        var m = good
        m.torsoTiltImpact = 22
        XCTAssertTrue(RuleCoach.feedback(setup: dtl, metrics: m).headline.contains("提早起身"))
        XCTAssertTrue(RuleCoach.feedback(setup: faceOn, metrics: m).headline.contains("正常範圍"))
    }

    func testFaceOnHeadTowardTarget() {
        var m = good
        m.headShiftX = 0.3
        XCTAssertTrue(RuleCoach.feedback(setup: faceOn, metrics: m).headline.contains("往目標衝"))
        var lefty = faceOn
        lefty.handedness = .left
        XCTAssertFalse(RuleCoach.feedback(setup: lefty, metrics: m).headline.contains("往目標衝"))
        m.headShiftX = -0.3
        XCTAssertTrue(RuleCoach.feedback(setup: lefty, metrics: m).headline.contains("往目標衝"))
    }

    func testSimulatorData() {
        let link = SimLink(values: [.clubSpeed: 80, .ballSpeed: 96, .faceAngle: 3, .clubPath: -4])
        let f = RuleCoach.feedback(setup: dtl, metrics: good, simLink: link)
        XCTAssertTrue(f.headline.contains("擊球點"))
        XCTAssertTrue(f.evidence.contains { $0.contains("往右彎") })
        XCTAssertEqual(f.dataGaps, [])
    }

    func testSharePrompt() {
        let text = SharePrompt.text(setup: dtl, metrics: good, playbackSpeed: .realTime, frameCount: 4,
                                    equipment: nil, background: nil, simLink: SimLink(clubSpeed: 80))
        XCTAssertTrue(text.hasPrefix("請你當我的高爾夫教練"))
        XCTAssertTrue(text.contains("附上 4 張關鍵畫格"))
        XCTAssertFalse(text.contains("confidence"))
        let noFrames = SharePrompt.text(setup: dtl, metrics: good, playbackSpeed: .realTime, frameCount: 0,
                                        equipment: nil, background: nil, simLink: nil)
        XCTAssertTrue(noFrames.contains("這次沒有附圖"))
    }
}
