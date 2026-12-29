import XCTest
@testable import GolfCoach

/// 匯出影片時球路線的動畫：擊球前看不到、擊球後依時間畫完
final class TracerVideoExporterTests: XCTestCase {
    private func shot(impact: Double?) -> ShotRecord {
        var s = ShotRecord(videoFileName: "a.mov", source: .library, setup: ShotSetup())
        if let impact {
            var m = SwingMetrics()
            m.phases.impact = impact
            s.metrics = m
        }
        return s
    }

    func testStrokeStartsAtImpactAndFinishes() {
        let s = shot(impact: 2)
        let points = TracerMath.points(BallTracer(ball: TracerPoint(x: 0.5, y: 0.85)), shot: s)
        let frames = TracerVideoExporter.strokeKeyframes(points: points, shot: s, size: CGSize(width: 720, height: 1280), duration: 5)
        XCTAssertEqual(frames.keyTimes.count, frames.values.count)
        XCTAssertEqual(frames.keyTimes.first, 0)
        XCTAssertEqual(frames.keyTimes.last!, 1, accuracy: 1e-9)
        // 擊球前（2 秒前）是 0，畫完是 1，中間不會倒退
        for (t, v) in zip(frames.keyTimes, frames.values) where t * 5 < 1.99 { XCTAssertEqual(v, 0) }
        XCTAssertEqual(frames.values.last!, 1, accuracy: 1e-9)
        XCTAssertEqual(zip(frames.values, frames.values.dropFirst()).allSatisfy { $0 <= $1 + 1e-12 }, true)
    }

    func testWithoutImpactShowsWholeLine() {
        let s = shot(impact: nil)
        let points = TracerMath.points(BallTracer(ball: TracerPoint(x: 0.5, y: 0.85)), shot: s)
        let frames = TracerVideoExporter.strokeKeyframes(points: points, shot: s, size: CGSize(width: 720, height: 1280), duration: 3)
        XCTAssertTrue(frames.values.allSatisfy { $0 == 1 })
    }
}
