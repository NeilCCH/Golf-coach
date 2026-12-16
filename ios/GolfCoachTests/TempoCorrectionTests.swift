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
        XCTAssertTrue(TempoCorrection.shotLines(shot(0.63, 0.3), t).first?.contains("3 球") == true)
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

    // Muse 規格的驗收情境（2026-12-16 實測：本人約 0.89／0.31 秒，舊的歷史平均約 0.62／0.31 秒）

    private func history(_ club: String, _ back: Double, _ down: Double, version: Int = SwingAnalyzer.version) -> ShotRecord {
        var s = shot(back, down, version: version)
        s.setup.club = club
        return s
    }

    private var fastHistory: [ShotRecord] {
        [history("1 號木", 0.62, 0.31), history("1 號木", 0.6, 0.3), history("7 號木", 0.64, 0.32)]
    }

    private func prompt(_ s: ShotRecord, videos: [ShotRecord]) -> String {
        let t = TempoCorrection.effective(s, videos: videos)
        var b = PlayerBackground(profile: [], insights: [])
        b.shotTempo = TempoCorrection.shotLines(s, t)
        b.tempoHistory = TempoCorrection.historyLines(s, t, videos: videos)
        return CoachPrompt.context(setup: s.setup, metrics: TempoCorrection.coachMetrics(s.metrics!, t), playbackSpeed: .realTime,
                                   frameCount: 0, background: b)
    }

    func testDeviceWinsAndHistoryIsOnlyReference() throws {
        let s = shot(0.88, 0.32, device: DeviceTempo(backswing: 0.89, downswing: 0.31))
        let text = prompt(s, videos: [s] + fastHistory)
        XCTAssertTrue(text.contains("這一球的上桿時間：0.89 秒；下桿時間：0.31 秒；節奏比：2.9 : 1"), text)
        XCTAssertTrue(text.contains("節奏來源：使用者自填的設備數據（這一球，以此為準）"))
        let historyLine = try XCTUnwrap(text.components(separatedBy: "\n").first { $0.contains("歷史影片平均") })
        XCTAssertTrue(historyLine.contains("僅供比較快慢，不是這一球"))
        XCTAssertFalse(historyLine.contains("設備數據"))
        XCTAssertFalse(historyLine.contains("以此為準"))
        let mark = try XCTUnwrap(text.range(of: "以此為準")), background = try XCTUnwrap(text.range(of: "【球友背景】"))
        XCTAssertTrue(mark.lowerBound < background.lowerBound)
    }

    func testWithoutDeviceUsesThisVideo() {
        let s = shot(0.88, 0.32)
        let text = prompt(s, videos: [s] + fastHistory)
        XCTAssertTrue(text.contains("這一球的上桿時間：0.88 秒"))
        XCTAssertTrue(text.contains("節奏來源：本支影片量測"))
        XCTAssertFalse(text.contains("設備數據（這一球"))
    }

    func testSaysWhenSwingDiffersFromUsual() {
        let s = shot(0.88, 0.32, device: DeviceTempo(backswing: 0.89, downswing: 0.31))
        XCTAssertTrue(prompt(s, videos: [s] + fastHistory).contains("這一球的節奏比 2.9 : 1，比平常的 2.0 : 1 高超過 15%"))
    }

    func testFlagsDeviceVideoConflictOnSameSwing() {
        let s = shot(0.62, 0.31, device: DeviceTempo(backswing: 0.89, downswing: 0.31))
        XCTAssertTrue(TempoCorrection.shotLines(s, TempoCorrection.effective(s, videos: []))[1].contains("差距超過 15%"))
        let close = shot(0.88, 0.32, device: DeviceTempo(backswing: 0.89, downswing: 0.31))
        XCTAssertEqual(TempoCorrection.shotLines(close, TempoCorrection.effective(close, videos: [])).count, 1)
    }

    func testHistoryExcludesOldSlowMotionAndOtherAngle() throws {
        let old = history("1 號木", 0.5, 0.3, version: SwingAnalyzer.tempoVersion - 1)
        var slow = history("1 號木", 0.5, 0.3)
        slow.metrics?.issues = ["影片的揮桿秒數偏長，可能是慢動作；節奏秒數先不顯示。"]
        var faceOn = history("1 號木", 0.5, 0.3)
        faceOn.setup.cameraAngle = .faceOn
        let h = try XCTUnwrap(TempoCorrection.history(fastHistory + [old, slow, faceOn], cameraAngle: .downTheLine))
        XCTAssertEqual(h.n, 3)
        XCTAssertEqual(h.clubs, [.init(club: "1 號木", count: 2), .init(club: "7 號木", count: 1)])
        XCTAssertEqual(TempoCorrection.staleShots(fastHistory + [old]).map(\.id), [old.id])
    }

    func testHistoryUsesDeviceValuesAndNeedsThree() throws {
        var withDevice = history("1 號木", 0.6, 0.3)
        withDevice.deviceTempo = DeviceTempo(backswing: 0.9, downswing: 0.3)
        XCTAssertEqual(try XCTUnwrap(TempoCorrection.history([withDevice])).backswing, 0.9, accuracy: 1e-9)
        let s = shot(0.88, 0.32)
        XCTAssertTrue(TempoCorrection.historyLines(s, TempoCorrection.effective(s, videos: []), videos: Array(fastHistory.prefix(2))).isEmpty)
    }
}
