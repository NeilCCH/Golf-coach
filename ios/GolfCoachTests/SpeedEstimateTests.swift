import XCTest
@testable import GolfCoach

final class SpeedEstimateTests: XCTestCase {
    /// 下桿以固定速度移動的合成揮桿：頂點 1.4s → 擊球 1.7s；軀幹長 0.25
    private func swing(scale: Double = 1, stretch: Double = 1) -> PoseSequence {
        var frames: [PoseFrame] = []
        var i = 0
        while Double(i) / 60 <= 2.8 {
            let t = Double(i) / 60
            let d = 0.5 * scale
            let y: Double
            switch t {
            case ..<0.5: y = 0.3
            case ..<1.4: y = 0.3 + d * (t - 0.5) / 0.9
            case ..<1.7: y = 0.3 + d - d * (t - 1.4) / 0.3
            case ..<2.3: y = 0.3 + 0.55 * (t - 1.7) / 0.6
            default: y = 0.85
            }
            frames.append(PoseFrame(time: t * stretch, joints: [
                .root: JointPoint(x: 0.5, y: 0.2, confidence: 0.9),
                .neck: JointPoint(x: 0.5, y: 0.45, confidence: 0.9),
                .nose: JointPoint(x: 0.52, y: 0.5, confidence: 0.9),
                .leftWrist: JointPoint(x: 0.52, y: y, confidence: 0.8),
                .rightWrist: JointPoint(x: 0.54, y: y, confidence: 0.8),
            ]))
            i += 1
        }
        return PoseSequence(frames: frames, aspectRatio: 1)
    }

    private func shot(_ club: String, hand: Double, link: SimLink? = nil, frames: Int = 18,
                      angle: CameraAngle = .faceOn) -> ShotRecord {
        var metrics = SwingMetrics()
        metrics.handSpeed = hand
        metrics.downswingFrames = frames
        var s = ShotRecord(videoFileName: "x.mov", source: .camera,
                           setup: ShotSetup(club: club, handedness: .right, cameraAngle: angle, goal: ""))
        s.metrics = metrics
        s.simLink = link
        return s
    }

    private func truth(_ hand: Double, _ club: String) -> Double { 14 * hand * SpeedEstimator.lengthFactor(club) }

    private var calib: [ShotRecord] {
        [6, 6.4, 6.8, 7.2, 7.6].map { h in shot("7 號鐵", hand: h, link: SimLink(clubSpeed: truth(h, "7 號鐵"), carry: 140)) }
    }

    func testMeasuresHandSpeed() throws {
        let m = SwingAnalyzer.analyze(swing())
        let hand = try XCTUnwrap(m.handSpeed)
        XCTAssertGreaterThan(hand, 5.5)
        XCTAssertLessThan(hand, 7.5)
        XCTAssertGreaterThan(try XCTUnwrap(m.downswingFrames), 14)
        XCTAssertGreaterThan(try XCTUnwrap(SwingAnalyzer.analyze(swing(scale: 1.2)).handSpeed), hand)
    }

    func testHandSpeedUsesRealTime() throws {
        let real = try XCTUnwrap(SwingAnalyzer.analyze(swing()).handSpeed)
        let slow = try XCTUnwrap(SwingAnalyzer.analyze(swing(stretch: 4), timeScale: 0.25).handSpeed)
        XCTAssertEqual(slow, real, accuracy: 0.1)
    }

    func testNeedsEnoughCalibration() throws {
        let e = try XCTUnwrap(SpeedEstimator.estimate(for: shot("7 號鐵", hand: 7), videos: Array(calib.prefix(4)), sims: []))
        XCTAssertEqual(e.calibrated, 4)
        // 還沒校正：一般比例粗估，再往這支桿已知的模擬器桿速拉
        XCTAssertFalse(e.calibratedModel)
        XCTAssertEqual(e.priorSource, "sim")
        let c = try XCTUnwrap(e.clubSpeed)
        let raw = 5.9 * 7 * SpeedEstimator.lengthFactor("7 號鐵")
        let prior = try XCTUnwrap(e.priorValue)
        XCTAssertGreaterThan(c.value, min(raw, prior))
        XCTAssertLessThan(c.value, max(raw, prior))
        XCTAssertNotNil(e.carry)
    }

    func testSameCameraAngleAndSkipsItself() throws {
        let other = calib.map { s -> ShotRecord in var c = s; c.setup.cameraAngle = .downTheLine; return c }
        XCTAssertEqual(SpeedEstimator.estimate(for: shot("7 號鐵", hand: 7), videos: other, sims: [])?.calibrated, 0)
        let all = calib
        XCTAssertEqual(SpeedEstimator.estimate(for: all[0], videos: all, sims: [])?.calibrated, 4)
    }

    func testEstimatesAcrossClubs() throws {
        let e = try XCTUnwrap(SpeedEstimator.estimate(for: shot("1 號木", hand: 7), videos: calib, sims: []))
        XCTAssertTrue(e.calibratedModel)
        let speed = try XCTUnwrap(e.clubSpeed)
        XCTAssertEqual(speed.value, truth(7, "1 號木"), accuracy: 0.5)
        XCTAssertLessThan(speed.lo, speed.value)
        XCTAssertEqual(e.personalBasis, false)
        XCTAssertEqual(try XCTUnwrap(e.carry).value, speed.value * 2.25, accuracy: 0.5)
    }

    func testPersonalCarryRatio() throws {
        func sim(_ speed: Double, _ ball: Double?, _ carry: Double, excluded: Bool = false) -> SimShot {
            var s = SimShot()
            s.excluded = excluded
            s[.clubSpeed] = speed
            if let ball { s[.ballSpeed] = ball }
            s[.carry] = carry
            return s
        }
        let session = SimSession(club: "1 號木", handedness: .right,
                                 shots: [sim(100, 140, 200), sim(100, 142, 205), sim(100, 141, 210), sim(100, nil, 300, excluded: true)])
        let e = try XCTUnwrap(SpeedEstimator.estimate(for: shot("1 號木", hand: 7), videos: calib, sims: [session]))
        XCTAssertEqual(e.personalBasis, true)
        XCTAssertEqual(e.basisCount, 3)
        let speed = try XCTUnwrap(e.clubSpeed).value
        XCTAssertEqual(try XCTUnwrap(e.carry).value / speed, 2.05, accuracy: 0.01)
        XCTAssertEqual(try XCTUnwrap(e.ballSpeed).value / speed, 1.41, accuracy: 0.01)
    }

    func testLowFrameRateWidensRange() throws {
        let a = try XCTUnwrap(SpeedEstimator.estimate(for: shot("7 號鐵", hand: 7), videos: calib, sims: [])?.clubSpeed)
        let e = try XCTUnwrap(SpeedEstimator.estimate(for: shot("7 號鐵", hand: 7, frames: 4), videos: calib, sims: []))
        XCTAssertTrue(e.lowFrameRate)
        let b = try XCTUnwrap(e.clubSpeed)
        XCTAssertGreaterThan(b.hi - b.lo, a.hi - a.lo)
    }

    func testFitModel() throws {
        let model = try XCTUnwrap(SpeedEstimator.fit(SpeedEstimator.calibrationPoints(calib)))
        XCTAssertEqual(model.k, 14, accuracy: 0.01)
        XCTAssertGreaterThanOrEqual(model.errorMph, 2)
    }

    func testSimLinkCopiesAllFieldsAndFeedsCoach() {
        var sim = SimShot()
        sim[.clubSpeed] = 96
        sim[.ballSpeed] = 138
        sim[.launchH] = -2.5
        sim[.carry] = 214
        sim.shotType = "Draw"
        let link = SimLink(shot: sim, sessionID: nil)
        XCTAssertEqual(link.simShotID, sim.id)
        XCTAssertEqual(link.clubSpeed, 96)
        XCTAssertEqual(link.carry, 214)
        let line = link.coachLines.first ?? ""
        XCTAssertTrue(line.contains("2.5° L"), line)
        XCTAssertTrue(line.contains("1.44"), line)
        XCTAssertTrue(line.contains("球路 Draw"), line)
        let prompt = CoachPrompt.context(setup: ShotSetup(), metrics: SwingMetrics(), playbackSpeed: .realTime,
                                         frameCount: 0, simLink: link)
        XCTAssertTrue(prompt.contains("這一球的模擬器數據"))
        XCTAssertTrue(SimLink(clubSpeed: nil).coachLines.isEmpty)
    }

    func testCapsImplausibleSpeed() throws {
        let e = try XCTUnwrap(SpeedEstimator.estimate(for: shot("1 號木", hand: 40), videos: [], sims: []))
        XCTAssertLessThanOrEqual(try XCTUnwrap(e.clubSpeed).value, SpeedEstimator.maxDriverMph)
        XCTAssertTrue(e.capped)
    }

    func testUsesOwnSimulatorSpeeds() throws {
        var session = SimSession(club: "1 號木", handedness: .right)
        session.shots = [98.0, 100, 101, 99, 102].map { var s = SimShot(); s[.clubSpeed] = $0; return s }
        let e = try XCTUnwrap(SpeedEstimator.estimate(for: shot("1 號木", hand: 22), videos: [], sims: [session]))
        XCTAssertEqual(e.priorSource, "sim")
        let v = try XCTUnwrap(e.clubSpeed).value
        XCTAssertGreaterThan(v, 95)
        XCTAssertLessThan(v, 108)
    }

    func testUsesSelfEstimatedCarry() throws {
        let e = try XCTUnwrap(SpeedEstimator.estimate(for: shot("1 號木", hand: 22), videos: [], sims: [], profileDriverCarry: "200–220 碼"))
        XCTAssertEqual(e.priorSource, "profile")
        XCTAssertLessThan(try XCTUnwrap(e.clubSpeed).value, 110)
    }
}
