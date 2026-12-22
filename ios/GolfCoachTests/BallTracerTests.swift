import XCTest
@testable import GolfCoach

/// 球路疊圖：和網頁版 web/tests/tracer.test.ts 用一樣的情境
final class BallTracerTests: XCTestCase {
    private let base = BallTracer(ball: TracerPoint(x: 0.5, y: 0.85))

    private func shot(angle: CameraAngle = .downTheLine, hand: Handedness = .right, sim: SimLink? = nil) -> ShotRecord {
        var setup = ShotSetup()
        setup.cameraAngle = angle
        setup.handedness = hand
        var s = ShotRecord(videoFileName: "a.mov", source: .library, setup: setup)
        s.simLink = sim
        return s
    }

    func testRisesToApexAndLandsBelowIt() {
        let pts = TracerMath.points(base, shot: shot())
        XCTAssertEqual(pts[0], TracerPoint(x: 0.5, y: 0.85))
        let apex = pts.map(\.y).min()!
        let end = pts.last!
        XCTAssertLessThan(apex, 0.45)
        XCTAssertGreaterThan(end.y, apex)
        XCTAssertLessThan(end.y, 0.85)
        for p in pts { XCTAssertEqual(p.x, 0.5, accuracy: 1e-9) }
    }

    func testHigherShotsPeakHigher() {
        func top(_ h: BallTracer.Height) -> Double {
            var t = base
            t.height = h
            return TracerMath.points(t, shot: shot()).map(\.y).min()!
        }
        XCTAssertLessThan(top(.high), top(.mid))
        XCTAssertLessThan(top(.mid), top(.low))
    }

    func testCurvesBendGradually() {
        var left = base
        left.curve = .left
        let pts = TracerMath.points(left, shot: shot())
        let end = pts.last!
        XCTAssertLessThan(end.x, 0.5)
        XCTAssertGreaterThan(pts[24].x, 0.5 + (end.x - 0.5) * 0.5, "中段還在起點和落點連線的右邊")
        var right = base
        right.curve = .right
        XCTAssertGreaterThan(TracerMath.points(right, shot: shot()).last!.x, 0.5)
    }

    func testEndsOnDraggedLanding() {
        var t = base
        t.curve = .right
        t.land = TracerPoint(x: 0.3, y: 0.3)
        let end = TracerMath.points(t, shot: shot()).last!
        XCTAssertEqual(end.x, 0.3, accuracy: 1e-9)
        XCTAssertEqual(end.y, 0.3, accuracy: 1e-9)
        XCTAssertEqual(TracerMath.landing(t, shot: shot()), t.land)
    }

    func testFaceOnFliesTowardTargetSide() {
        XCTAssertGreaterThan(TracerMath.points(base, shot: shot(angle: .faceOn)).last!.x, 0.9)
        XCTAssertLessThan(TracerMath.points(base, shot: shot(angle: .faceOn, hand: .left)).last!.x, 0.1)
    }

    func testUsesSimulatorWhenAsked() {
        let sim = SimLink(values: [.launchH: -4, .spinAxis: 8, .height: 120])
        var t = base
        t.useSim = true
        let s = TracerMath.shape(t, sim: sim, club: "7 號鐵")
        XCTAssertLessThan(s.start, 0)
        XCTAssertGreaterThan(s.bend, 0)
        XCTAssertGreaterThan(s.apex, TracerMath.shape(base, sim: nil, club: "7 號鐵").apex)
        XCTAssertEqual(TracerMath.shape(base, sim: sim, club: "7 號鐵").bend, 0, "沒勾就用手選的球路")
        XCTAssertEqual(TracerMath.defaultTracer(for: shot(sim: sim)).useSim, true)
        XCTAssertNil(TracerMath.defaultTracer(for: shot()).useSim)
    }

    func testProgressFollowsImpactInRealTime() {
        var s = shot()
        var m = SwingMetrics()
        m.phases.impact = 2
        s.metrics = m
        XCTAssertEqual(TracerMath.progress(videoTime: 1.9, shot: s), 0)
        XCTAssertGreaterThan(TracerMath.progress(videoTime: 2 + TracerMath.traceSeconds / 2, shot: s), 0.5)
        XCTAssertEqual(TracerMath.progress(videoTime: 2 + TracerMath.traceSeconds, shot: s), 1)
        s.playbackSpeed = .slow4x
        XCTAssertLessThan(TracerMath.progress(videoTime: 2 + TracerMath.traceSeconds, shot: s), 1)
        XCTAssertEqual(TracerMath.progress(videoTime: 2 + TracerMath.traceSeconds * 4, shot: s), 1)
        XCTAssertEqual(TracerMath.progress(videoTime: 0, shot: shot()), 1, "沒有擊球時間就整條顯示")
    }

    func testPartialPathAndContentRect() {
        let pts = [TracerPoint(x: 0, y: 0), TracerPoint(x: 1, y: 0), TracerPoint(x: 2, y: 0)]
        XCTAssertTrue(TracerMath.partial(pts, progress: 0).isEmpty)
        XCTAssertEqual(TracerMath.partial(pts, progress: 0.75), [pts[0], pts[1], TracerPoint(x: 1.5, y: 0)])
        XCTAssertEqual(TracerMath.partial(pts, progress: 1), pts)
        let r = TracerMath.contentRect(box: CGSize(width: 400, height: 300), video: CGSize(width: 1080, height: 1920))
        XCTAssertEqual(r.width, 168.75, accuracy: 1e-6)
        XCTAssertEqual(r.minX, (400 - 168.75) / 2, accuracy: 1e-6)
    }

    func testOldRecordsWithoutTracerStillDecode() throws {
        let data = try JSONEncoder().encode(shot())
        var json = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        json.removeValue(forKey: "tracer")
        let decoded = try JSONDecoder().decode(ShotRecord.self, from: JSONSerialization.data(withJSONObject: json))
        XCTAssertNil(decoded.tracer)
    }
}
