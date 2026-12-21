import XCTest
@testable import GolfCoach

/// 自動剪球：和網頁版 web/tests/swingSplit.test.ts 用一樣的情境
final class SwingSplitTests: XCTestCase {
    /// 一段雙手高度的變化：(真實秒數, 起點高度, 終點高度)
    typealias Seg = (Double, Double, Double)

    private let rootY = 0.4
    private let neckY = 0.7

    private func frame(_ time: Double, _ h: Double?) -> PoseFrame {
        guard let h else { return PoseFrame(time: time, joints: [:]) }
        let y = rootY + h * (neckY - rootY)
        func p(_ yy: Double) -> JointPoint { JointPoint(x: 0.5, y: yy, confidence: 0.9) }
        return PoseFrame(time: time, joints: [.neck: p(neckY), .root: p(rootY), .leftWrist: p(y), .rightWrist: p(y)])
    }

    private func timeline(_ segs: [Seg], fps: Double = 8, scale: Double = 1) -> (frames: [PoseFrame], duration: Double) {
        var frames: [PoseFrame] = []
        var t0 = 0.0
        for (len, from, to) in segs {
            let count = max(1, Int((len * fps).rounded()))
            for k in 0..<count {
                let real = t0 + Double(k) / Double(count) * len
                frames.append(frame(real / scale, from + (to - from) * Double(k) / Double(count)))
            }
            t0 += len
        }
        return (frames, t0 / scale)
    }

    /// 一次完整揮桿：準備靜止 → 上桿 → 快速下桿 → 收桿舉高 → 慢慢放下 → 走開
    private let swing: [Seg] = [
        (1.5, -0.3, -0.28),
        (0.9, -0.3, 1.2),
        (0.3, 1.2, -0.3),
        (0.4, -0.3, 1.1),
        (1.5, 1.1, 1.0),
        (2.0, 1.0, -0.3),
        (3.0, -0.3, -0.3),
    ]

    func testHandHeightIsRelativeToBody() {
        XCTAssertEqual(SwingSplit.handHeight(frame(0, 1))!, 1, accuracy: 1e-9)
        XCTAssertEqual(SwingSplit.handHeight(frame(0, -0.5))!, -0.5, accuracy: 1e-9)
        XCTAssertNil(SwingSplit.handHeight(frame(0, nil)))
    }

    func testFindsEachSwingAndIgnoresFinish() {
        let (frames, duration) = timeline(swing + swing + swing)
        let found = SwingSplit.find(frames, duration: duration)
        XCTAssertEqual(found.count, 3)
        let len = swing.map(\.0).reduce(0, +)
        for (k, s) in found.enumerated() {
            XCTAssertLessThan(abs(s.impact - (Double(k) * len + 2.7)), 0.3)
            XCTAssertLessThan(s.top, s.impact)
            XCTAssertLessThan(s.address, s.top)
            XCTAssertLessThanOrEqual(s.start, s.address)
            XCTAssertGreaterThan(s.end, s.impact)
        }
        for k in 1..<found.count {
            XCTAssertGreaterThanOrEqual(found[k].start, found[k - 1].end, "片段不重疊")
        }
    }

    func testClipIsThreeSecondsBeforeAndTwoAfterImpact() throws {
        let (frames, duration) = timeline([(3, -0.3, -0.3)] + swing)
        let s = try XCTUnwrap(SwingSplit.find(frames, duration: duration).first)
        XCTAssertEqual(s.impact - s.start, SwingSplit.clipBefore, accuracy: 0.5)
        XCTAssertEqual(s.end - s.impact, SwingSplit.clipAfter, accuracy: 0.5)
    }

    func testIgnoresWagglesAndSlowArmRaises() {
        let (frames, duration) = timeline([
            (2, -0.3, -0.3),
            (0.5, -0.3, 0.3),
            (0.5, 0.3, -0.3),
            (1, -0.3, -0.3),
            (1.5, -0.3, 1.0),
            (3, 1.0, -0.3),
            (2, -0.3, -0.3),
        ])
        XCTAssertTrue(SwingSplit.find(frames, duration: duration).isEmpty)
    }

    func testWorksOnSlowMotionFile() {
        let (frames, duration) = timeline(swing + swing, scale: 0.25)
        let found = SwingSplit.find(frames, duration: duration, timeScale: 0.25)
        XCTAssertEqual(found.count, 2)
        XCTAssertLessThan(abs(found[0].impact - 2.7 * 4), 1.2, "影片秒數是真實秒數的 4 倍")
    }

    func testKeepsHandsThatLeaveTopOfFrame() {
        let (frames, duration) = timeline(swing)
        let holed = frames.enumerated().map { k, f -> PoseFrame in
            guard (17...19).contains(k) else { return f }
            return PoseFrame(time: f.time, joints: f.joints.filter { $0.key == .neck || $0.key == .root })
        }
        XCTAssertEqual(SwingSplit.find(holed, duration: duration).count, 1)
    }

    func testClipRecordsCopySetupAndDropMetrics() {
        var long = ShotRecord(videoFileName: "long.mov", source: .library, setup: ShotSetup(),
                              playbackSpeed: .slow4x, recordedFrameRate: 240)
        long.createdAt = Date(timeIntervalSince1970: 1000)
        long.coach = nil
        let swings = [
            SwingSplit.Candidate(address: 2, top: 3, impact: 3.3, start: 0.3, end: 5.3),
            SwingSplit.Candidate(address: 12, top: 13, impact: 13.3, start: 10.3, end: 15.3),
        ]
        let clips = ShotStore.clipRecords(from: long, swings: swings, fileNames: ["a.mov", "b.mov"])
        XCTAssertEqual(clips.map(\.videoFileName), ["a.mov", "b.mov"])
        XCTAssertEqual(clips[1].createdAt.timeIntervalSince1970, 1010.3, accuracy: 1e-6)
        XCTAssertEqual(clips[0].playbackSpeed, .slow4x)
        XCTAssertEqual(clips[0].recordedFrameRate, 240)
        XCTAssertNil(clips[0].metrics)
        XCTAssertNotEqual(clips[0].id, long.id)
    }

    @MainActor
    func testFailedSplitLeavesOriginalUntouched() async throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("SplitTests-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: dir) }
        let incoming = dir.appendingPathComponent("incoming.mov")
        try Data("not a real video".utf8).write(to: incoming)
        let store = ShotStore(directory: dir)
        let shot = try store.addShot(tempVideo: incoming, source: .library, frameRate: nil)
        let swing = SwingSplit.Candidate(address: 1, top: 2, impact: 2.3, start: 0, end: 4)
        do {
            try await store.split(shot.id, swings: [swing])
            XCTFail("壞掉的影片不該切成功")
        } catch {}
        XCTAssertEqual(store.shots.map(\.id), [shot.id])
        XCTAssertTrue(FileManager.default.fileExists(atPath: store.videoURL(for: shot).path))
        let files = try FileManager.default.contentsOfDirectory(atPath: dir.appendingPathComponent("Videos").path)
        XCTAssertEqual(files, [shot.videoFileName], "失敗時不能留下切到一半的片段")
    }
}
