import XCTest
@testable import GolfCoach

final class SwingAnalyzerTests: XCTestCase {
    /// 產生一段合成揮桿：準備 → 0.5s 起桿 → 1.4s 頂點 → 1.7s 擊球 → 2.3s 收桿
    private func syntheticSwing(fps: Double = 60, torsoTiltDegrees: Double = 35, dropWristEvery: Int = 0) -> PoseSequence {
        var frames: [PoseFrame] = []
        let end = 2.8
        var i = 0
        var t = 0.0
        let tilt = torsoTiltDegrees * .pi / 180
        while t <= end {
            let handY: Double
            switch t {
            case ..<0.5: handY = 0.30
            case ..<1.4: handY = 0.30 + 0.50 * (t - 0.5) / 0.9
            case ..<1.7: handY = 0.80 - 0.50 * (t - 1.4) / 0.3
            case ..<2.3: handY = 0.30 + 0.55 * (t - 1.7) / 0.6
            default: handY = 0.85
            }
            let root = JointPoint(x: 0.5, y: 0.45, confidence: 0.9)
            let neck = JointPoint(x: 0.5 + 0.2 * sin(tilt), y: 0.45 + 0.2 * cos(tilt), confidence: 0.9)
            var joints: [JointName: JointPoint] = [.root: root, .neck: neck,
                                                   .nose: JointPoint(x: neck.x + 0.02, y: neck.y + 0.03, confidence: 0.9)]
            if dropWristEvery == 0 || i % dropWristEvery != 0 {
                joints[.leftWrist] = JointPoint(x: 0.52, y: handY, confidence: 0.8)
                joints[.rightWrist] = JointPoint(x: 0.54, y: handY, confidence: 0.8)
            }
            frames.append(PoseFrame(time: t, joints: joints))
            i += 1
            t = Double(i) / fps
        }
        return PoseSequence(frames: frames, aspectRatio: 1)
    }

    func testFindsPhasesAndTempo() throws {
        let m = SwingAnalyzer.analyze(syntheticSwing())
        XCTAssertTrue(m.hasSwing)
        XCTAssertEqual(try XCTUnwrap(m.phases.top), 1.4, accuracy: 0.05)
        XCTAssertEqual(try XCTUnwrap(m.phases.impact), 1.7, accuracy: 0.05)
        XCTAssertEqual(try XCTUnwrap(m.phases.finish), 2.3, accuracy: 0.1)
        XCTAssertEqual(try XCTUnwrap(m.downswingSeconds), 0.3, accuracy: 0.05)
        let ratio = try XCTUnwrap(m.tempoRatio)
        XCTAssertGreaterThan(ratio, 2.4)
        XCTAssertLessThan(ratio, 3.3)
        XCTAssertTrue(m.issues.isEmpty, "\(m.issues)")
    }

    func testTimeScaleConvertsSlowMotionVideo() throws {
        let real = SwingAnalyzer.analyze(syntheticSwing())
        let slowed = SwingAnalyzer.analyze(syntheticSwing(), timeScale: 0.125)
        XCTAssertEqual(try XCTUnwrap(slowed.downswingSeconds), try XCTUnwrap(real.downswingSeconds) * 0.125, accuracy: 0.001)
        XCTAssertEqual(try XCTUnwrap(slowed.tempoRatio), try XCTUnwrap(real.tempoRatio), accuracy: 0.001)
        // 階段時間保留影片時間，方便跳到畫格
        XCTAssertEqual(slowed.phases.top, real.phases.top)
    }

    func testTorsoTilt() throws {
        let m = SwingAnalyzer.analyze(syntheticSwing(torsoTiltDegrees: 30))
        XCTAssertEqual(try XCTUnwrap(m.torsoTiltAddress), 30, accuracy: 0.5)
    }

    func testNoSwingReportsIssue() {
        var seq = syntheticSwing()
        seq.frames = seq.frames.map { frame in
            var f = frame
            f.joints[.leftWrist]?.y = 0.3
            f.joints[.rightWrist]?.y = 0.3
            return f
        }
        let m = SwingAnalyzer.analyze(seq)
        XCTAssertFalse(m.hasSwing)
        XCTAssertFalse(m.issues.isEmpty)
    }

    func testUnstableDetectionWarns() {
        let m = SwingAnalyzer.analyze(syntheticSwing(dropWristEvery: 2))
        XCTAssertLessThan(m.validFrameRatio, 0.6)
        XCTAssertTrue(m.issues.contains { $0.contains("人體偵測不穩定") })
    }

    func testEmptySequence() {
        let m = SwingAnalyzer.analyze(PoseSequence(frames: [], aspectRatio: 1))
        XCTAssertFalse(m.hasSwing)
        XCTAssertEqual(m.validFrameRatio, 0)
    }

    func testRecordingThatStopsAtTop() {
        var seq = syntheticSwing()
        seq.frames = seq.frames.filter { $0.time <= 1.45 }
        let m = SwingAnalyzer.analyze(seq)
        XCTAssertNotNil(m.phases.top)
        XCTAssertNil(m.phases.impact)
        XCTAssertTrue(m.issues.contains { $0.contains("找不到擊球畫格") })
    }
}

final class AICoachClientTests: XCTestCase {
    func testParsesStructuredOutput() throws {
        let feedback = """
        {"headline":"擊球時頭部前移","evidence":["擊球畫格頭部比準備時前移"],"drill":"打 10 球","retest_metric":"頭部位移 x","confidence":"medium","needs_reshoot":false,"reshoot_reason":"","data_gaps":["桿面角"]}
        """
        let body: [String: Any] = [
            "content": [["type": "thinking", "thinking": ""], ["type": "text", "text": feedback]],
            "stop_reason": "end_turn",
        ]
        let data = try JSONSerialization.data(withJSONObject: body)
        let parsed = try AICoachClient.parse(data)
        XCTAssertEqual(parsed.headline, "擊球時頭部前移")
        XCTAssertEqual(parsed.dataGaps, ["桿面角"])
        XCTAssertFalse(parsed.needsReshoot)
    }

    func testRefusalThrows() throws {
        let body: [String: Any] = ["content": [], "stop_reason": "refusal"]
        let data = try JSONSerialization.data(withJSONObject: body)
        XCTAssertThrowsError(try AICoachClient.parse(data)) { error in
            guard case AICoachError.refusal = error else { return XCTFail("unexpected \(error)") }
        }
    }

    func testPromptMentionsMissingValues() {
        let text = CoachPrompt.context(setup: ShotSetup(), metrics: SwingMetrics(), playbackSpeed: .realTime, frameCount: 0)
        XCTAssertTrue(text.contains("無法計算"))
        XCTAssertTrue(text.contains("不傳送畫格"))
    }
}
