import XCTest
@testable import GolfCoach

final class SwingAnalyzerTests: XCTestCase {
    /// 產生一段合成揮桿：準備 → 0.5s 起桿 → 1.4s 頂點 → 1.7s 擊球 → 2.3s 收桿
    private func syntheticSwing(fps: Double = 60, torsoTiltDegrees: Double = 35, dropWristEvery: Int = 0, stretch: Double = 1,
                                stance: Double = 0) -> PoseSequence {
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
            if stance > 0 {
                // 肩寬 0.1；腳踝寬 = stance × 肩寬
                joints[.leftShoulder] = JointPoint(x: neck.x - 0.05, y: neck.y, confidence: 0.9)
                joints[.rightShoulder] = JointPoint(x: neck.x + 0.05, y: neck.y, confidence: 0.9)
                joints[.leftAnkle] = JointPoint(x: 0.5 - stance * 0.05, y: 0.05, confidence: 0.9)
                joints[.rightAnkle] = JointPoint(x: 0.5 + stance * 0.05, y: 0.05, confidence: 0.9)
            }
            if dropWristEvery == 0 || i % dropWristEvery != 0 {
                joints[.leftWrist] = JointPoint(x: 0.52, y: handY, confidence: 0.8)
                joints[.rightWrist] = JointPoint(x: 0.54, y: handY, confidence: 0.8)
            }
            frames.append(PoseFrame(time: t * stretch, joints: joints))
            i += 1
            t = Double(i) / fps
        }
        return PoseSequence(frames: frames, aspectRatio: 1)
    }

    /// 只指定雙手高度的揮桿：points 是 (秒, 高度)，之間線性內插
    private func handProfile(_ points: [(Double, Double)], fps: Double = 60) -> PoseSequence {
        var frames: [PoseFrame] = []
        let end = points.last!.0
        var i = 0
        var t = 0.0
        while t <= end {
            let k = max(0, (points.firstIndex { $0.0 > t } ?? points.count) - 1)
            let (t0, y0) = points[k]
            let (t1, y1) = points[min(k + 1, points.count - 1)]
            let handY = t1 > t0 ? y0 + (y1 - y0) * (t - t0) / (t1 - t0) : y0
            frames.append(PoseFrame(time: t, joints: [
                .root: JointPoint(x: 0.5, y: 0.45, confidence: 0.9),
                .neck: JointPoint(x: 0.6, y: 0.61, confidence: 0.9),
                .leftWrist: JointPoint(x: 0.52, y: handY, confidence: 0.8),
                .rightWrist: JointPoint(x: 0.54, y: handY, confidence: 0.8),
            ]))
            i += 1
            t = Double(i) / fps
        }
        return PoseSequence(frames: frames, aspectRatio: 1)
    }

    func testFindsImpactWhenHandsStayAboveAddress() throws {
        // 擊球時雙手只回到準備高度上方 26%（後方拍攝常見），收桿和頂點一樣高並停住到影片結束
        let m = SwingAnalyzer.analyze(handProfile([(0, 0.3), (0.5, 0.3), (1.4, 0.8), (1.7, 0.43), (2.2, 0.8), (3.2, 0.8)]))
        XCTAssertEqual(try XCTUnwrap(m.phases.top), 1.4, accuracy: 0.1)
        XCTAssertEqual(try XCTUnwrap(m.phases.impact), 1.7, accuracy: 0.05)
        XCTAssertEqual(m.issues, [])
    }

    func testSlowlyLoweredHandsAreNotImpact() {
        // 舉高後慢慢放下（1.2 秒才掉到一半），不是擊球
        let m = SwingAnalyzer.analyze(handProfile([(0, 0.3), (0.5, 0.3), (1.4, 0.8), (2.0, 0.8), (3.2, 0.5), (3.4, 0.5)]))
        XCTAssertNil(m.phases.impact)
    }

    func testRecordsAddressPosture() throws {
        let m = SwingAnalyzer.analyze(syntheticSwing(torsoTiltDegrees: 0, stance: 1.3))
        XCTAssertEqual(try XCTUnwrap(m.addressStance), 1.3, accuracy: 0.01)
        // 雙手平均 x 0.53，骨盆 0.5，軀幹長 0.2
        XCTAssertEqual(try XCTUnwrap(m.addressReach), 0.15, accuracy: 0.01)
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
        // 同一支揮桿用 8 倍慢動作錄：影片時間拉長 8 倍
        let slowed = SwingAnalyzer.analyze(syntheticSwing(stretch: 8), timeScale: 0.125)
        XCTAssertEqual(try XCTUnwrap(slowed.downswingSeconds), try XCTUnwrap(real.downswingSeconds), accuracy: 0.01)
        XCTAssertEqual(try XCTUnwrap(slowed.tempoRatio), try XCTUnwrap(real.tempoRatio), accuracy: 0.1)
        // 階段時間保留影片時間，方便跳到畫格
        XCTAssertEqual(try XCTUnwrap(slowed.phases.top), try XCTUnwrap(real.phases.top) * 8, accuracy: 0.1)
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

    private func withHands(_ base: [JointName: JointPoint], x: Double, y: Double, confidence: Double = 0.8) -> [JointName: JointPoint] {
        var j = base
        j[.leftWrist] = JointPoint(x: x, y: y, confidence: confidence)
        j[.rightWrist] = JointPoint(x: x + 0.02, y: y, confidence: confidence)
        return j
    }

    func testIgnoresWalkingIntoShotBeforeAddress() throws {
        let swing = syntheticSwing()
        let base = swing.frames[0].joints
        var frames: [PoseFrame] = (0..<90).map { i in
            let t = Double(i) / 60
            return PoseFrame(time: t, joints: withHands(base, x: 0.3 + t * 0.1, y: 0.45 + 0.12 * sin(t * 6)))
        }
        frames += swing.frames.map { PoseFrame(time: $0.time + 1.5, joints: $0.joints) }
        let m = SwingAnalyzer.analyze(PoseSequence(frames: frames, aspectRatio: 1))
        XCTAssertEqual(try XCTUnwrap(m.phases.top), 2.9, accuracy: 0.1)
        XCTAssertEqual(try XCTUnwrap(m.phases.impact), 3.2, accuracy: 0.05)
        XCTAssertGreaterThan(try XCTUnwrap(m.backswingSeconds), try XCTUnwrap(m.downswingSeconds))
    }

    func testHandsAboveFrameTopCountAsHigh() throws {
        var seq = syntheticSwing()
        for k in seq.frames.indices {
            let w = seq.frames[k].joints[.leftWrist]!
            if w.y > 0.7 {
                seq.frames[k].joints = withHands(seq.frames[k].joints, x: w.x, y: 0.97 + (w.y - 0.7) * 1.5, confidence: 0.05)
            }
        }
        let m = SwingAnalyzer.analyze(seq)
        XCTAssertEqual(try XCTUnwrap(m.phases.top), 1.4, accuracy: 0.1)
        XCTAssertEqual(try XCTUnwrap(m.phases.impact), 1.7, accuracy: 0.05)
        XCTAssertEqual(try XCTUnwrap(m.downswingSeconds), 0.3, accuracy: 0.08)
        XCTAssertTrue(m.issues.contains { $0.contains("畫面邊緣") })
    }

    func testWristsVanishingAtTopEdgeStayHigh() throws {
        // Vision 對出框的關節不回傳：把 0.75 當畫面上緣，超過的手腕直接拿掉
        var seq = syntheticSwing()
        for k in seq.frames.indices {
            for name in [JointName.leftWrist, .rightWrist] {
                guard let w = seq.frames[k].joints[name] else { continue }
                if w.y > 0.75 {
                    seq.frames[k].joints[name] = nil
                } else {
                    seq.frames[k].joints[name] = JointPoint(x: w.x, y: w.y * 0.95 / 0.75, confidence: w.confidence)
                }
            }
        }
        let m = SwingAnalyzer.analyze(seq)
        XCTAssertEqual(try XCTUnwrap(m.phases.top), 1.4, accuracy: 0.12)
        XCTAssertEqual(try XCTUnwrap(m.phases.impact), 1.7, accuracy: 0.05)
        XCTAssertGreaterThan(try XCTUnwrap(m.backswingSeconds), try XCTUnwrap(m.downswingSeconds))
    }

    func testSlowSmoothTakeaway() throws {
        // 上桿前段很慢（緩起）：手的高度照平方曲線慢慢加速到 1.4 秒頂點
        var seq = syntheticSwing()
        for k in seq.frames.indices {
            let t = seq.frames[k].time
            if t >= 0.5 && t < 1.4 {
                let y = 0.3 + 0.5 * pow((t - 0.5) / 0.9, 2)
                seq.frames[k].joints = withHands(seq.frames[k].joints, x: 0.52, y: y)
            }
        }
        let m = SwingAnalyzer.analyze(seq)
        XCTAssertLessThan(try XCTUnwrap(m.phases.takeaway), 0.66)
        XCTAssertGreaterThan(try XCTUnwrap(m.backswingSeconds), 0.75)
    }

    func testSingleGlitchFrames() throws {
        var seq = syntheticSwing()
        for (t, y) in [(1.0, 0.05), (1.55, 0.95)] {
            let k = try XCTUnwrap(seq.frames.firstIndex { abs($0.time - t) < 1e-6 })
            seq.frames[k].joints = withHands(seq.frames[k].joints, x: 0.52, y: y)
        }
        let m = SwingAnalyzer.analyze(seq)
        XCTAssertEqual(try XCTUnwrap(m.phases.top), 1.4, accuracy: 0.05)
        XCTAssertEqual(try XCTUnwrap(m.phases.impact), 1.7, accuracy: 0.05)
    }

    func testReversedTempoIsNotReported() {
        let base = syntheticSwing().frames[0].joints
        var frames: [PoseFrame] = []
        var i = 0
        while Double(i) / 60 <= 4 {
            let t = Double(i) / 60
            let y: Double
            switch t {
            case ..<0.5: y = 0.3
            case ..<0.8: y = 0.3 + 0.5 * (t - 0.5) / 0.3
            case ..<2.3: y = 0.8 - 0.5 * (t - 0.8) / 1.5
            case ..<3.0: y = 0.3 + 0.5 * (t - 2.3) / 0.7
            default: y = 0.8
            }
            frames.append(PoseFrame(time: t, joints: withHands(base, x: 0.52, y: y)))
            i += 1
        }
        let m = SwingAnalyzer.analyze(PoseSequence(frames: frames, aspectRatio: 1))
        XCTAssertNil(m.tempoRatio)
        XCTAssertNil(m.backswingSeconds)
        XCTAssertTrue(m.issues.contains { $0.contains("不可靠") })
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
