import XCTest
@testable import GolfCoach

final class TempoCorrectionTests: XCTestCase {
    private func shot(_ back: Double, _ down: Double, device: DeviceTempo? = nil,
                      version: Int = SwingAnalyzer.version) -> ShotRecord {
        var m = SwingMetrics()
        m.backswingSeconds = back
        m.downswingSeconds = down
        m.tempoRatio = back / down
        m.analyzerVersion = version
        var s = ShotRecord(videoFileName: "x.mov", source: .camera, setup: ShotSetup())
        s.metrics = m
        s.deviceTempo = device
        return s
    }

    /// 影片上桿固定少算 0.2 秒、下桿多算 0.02 秒
    private var paired: [ShotRecord] {
        [0.7, 0.75, 0.8].map { b in shot(b, 0.36, device: DeviceTempo(backswing: b + 0.2, downswing: 0.34)) }
    }

    func testDeviceFirst() throws {
        let t = try XCTUnwrap(TempoCorrection.effective(shot(0.63, 0.3, device: DeviceTempo(backswing: 0.93, downswing: 0.34)), videos: []))
        XCTAssertEqual(t.source, .device)
        XCTAssertEqual(t.ratio, 0.93 / 0.34, accuracy: 1e-9)
    }

    func testVideoWhenTooFewPairs() throws {
        let t = try XCTUnwrap(TempoCorrection.effective(shot(0.63, 0.3), videos: Array(paired.prefix(2))))
        XCTAssertEqual(t.source, .video)
        XCTAssertEqual(t.backswing, 0.63)
    }

    func testCorrectsByMedianOffset() throws {
        let o = try XCTUnwrap(TempoCorrection.offset(paired))
        XCTAssertEqual(o.n, 3)
        XCTAssertEqual(o.backswing, 0.2, accuracy: 1e-9)
        XCTAssertEqual(o.downswing, -0.02, accuracy: 1e-9)
        let t = try XCTUnwrap(TempoCorrection.effective(shot(0.63, 0.3), videos: paired))
        XCTAssertEqual(t.source, .corrected)
        XCTAssertEqual(t.backswing, 0.83, accuracy: 1e-9)
        XCTAssertEqual(t.downswing, 0.28, accuracy: 1e-9)
        XCTAssertTrue(TempoCorrection.sourceLines(t).first?.contains("3 球") == true)
    }

    func testIgnoresOldAnalyzer() {
        let old = paired.map { s -> ShotRecord in var c = s; c.metrics?.analyzerVersion = SwingAnalyzer.tempoVersion - 1; return c }
        XCTAssertNil(TempoCorrection.offset(old))
    }

    func testCoachMetrics() throws {
        let s = shot(0.63, 0.3, device: DeviceTempo(backswing: 0.93, downswing: 0.34))
        let m = TempoCorrection.coachMetrics(try XCTUnwrap(s.metrics), TempoCorrection.effective(s, videos: []))
        XCTAssertEqual(m.backswingSeconds, 0.93)
        XCTAssertEqual(try XCTUnwrap(m.tempoRatio), 2.74, accuracy: 0.01)
    }

    func testDropsVideoTempoWarningsWithDeviceData() throws {
        var s = shot(0.63, 0.3, device: DeviceTempo(backswing: 0.93, downswing: 0.34))
        s.metrics?.issues = ["這支影片的上桿頂點或擊球時間點判斷不可靠，節奏秒數先不顯示。", "上桿頂點時手部接近或超出畫面邊緣。"]
        let m = TempoCorrection.coachMetrics(try XCTUnwrap(s.metrics), TempoCorrection.effective(s, videos: []))
        XCTAssertEqual(m.issues, ["上桿頂點時手部接近或超出畫面邊緣。"])
        XCTAssertEqual(m.downswingSeconds, 0.34)
    }
}
