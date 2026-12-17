import XCTest
@testable import GolfCoach

/// 存檔一致性：用暫存資料夾和會失敗的寫檔函式做故障注入
@MainActor
final class ShotStoreTests: XCTestCase {
    private struct DiskFull: Error {}
    private var dir: URL!

    override func setUp() async throws {
        dir = FileManager.default.temporaryDirectory.appendingPathComponent("ShotStoreTests-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    }

    override func tearDown() async throws {
        try? FileManager.default.removeItem(at: dir)
    }

    private func tempVideo() throws -> URL {
        let url = dir.appendingPathComponent("incoming-\(UUID().uuidString).mov")
        try Data("video".utf8).write(to: url)
        return url
    }

    private func videoFiles() -> [String] {
        (try? FileManager.default.contentsOfDirectory(atPath: dir.appendingPathComponent("Videos").path)) ?? []
    }

    func testAddSavesRecordAndVideoAndSurvivesReload() throws {
        let store = ShotStore(directory: dir)
        let shot = try store.addShot(tempVideo: try tempVideo(), source: .library, frameRate: nil)
        XCTAssertEqual(store.shots.map(\.id), [shot.id])
        XCTAssertTrue(FileManager.default.fileExists(atPath: store.videoURL(for: shot).path))
        let reloaded = ShotStore(directory: dir)
        XCTAssertEqual(reloaded.shots.map(\.id), [shot.id])
    }

    func testAddRollsBackWhenIndexWriteFails() throws {
        let store = ShotStore(directory: dir)
        store.writeIndex = { _, _ in throw DiskFull() }
        let incoming = try tempVideo()
        XCTAssertThrowsError(try store.addShot(tempVideo: incoming, source: .camera, frameRate: 240))
        XCTAssertTrue(store.shots.isEmpty)
        XCTAssertTrue(videoFiles().isEmpty, "影片要搬回原處，不能留在 App 資料夾")
        XCTAssertTrue(FileManager.default.fileExists(atPath: incoming.path))
        XCTAssertTrue(ShotStore(directory: dir).shots.isEmpty)
    }

    func testUpdateKeepsOldDataWhenWriteFails() throws {
        let store = ShotStore(directory: dir)
        var shot = try store.addShot(tempVideo: try tempVideo(), source: .library, frameRate: nil)
        store.writeIndex = { _, _ in throw DiskFull() }
        shot.playbackSpeed = .slow4x
        XCTAssertThrowsError(try store.tryUpdate(shot))
        XCTAssertEqual(store.shots.first?.playbackSpeed, .realTime)
        store.update(shot)
        XCTAssertNotNil(store.saveError)
        XCTAssertEqual(store.shots.first?.playbackSpeed, .realTime)
        XCTAssertEqual(ShotStore(directory: dir).shots.first?.playbackSpeed, .realTime)
    }

    func testDeleteKeepsRecordAndVideoWhenWriteFails() throws {
        let store = ShotStore(directory: dir)
        let shot = try store.addShot(tempVideo: try tempVideo(), source: .library, frameRate: nil)
        store.writeIndex = { _, _ in throw DiskFull() }
        store.delete(shot)
        XCTAssertNotNil(store.saveError)
        XCTAssertEqual(store.shots.map(\.id), [shot.id])
        XCTAssertTrue(FileManager.default.fileExists(atPath: store.videoURL(for: shot).path))
    }

    func testRecoversAfterFailure() throws {
        let store = ShotStore(directory: dir)
        var fail = true
        store.writeIndex = { data, url in
            if fail { throw DiskFull() }
            try data.write(to: url, options: .atomic)
        }
        XCTAssertThrowsError(try store.addShot(tempVideo: try tempVideo(), source: .library, frameRate: nil))
        fail = false
        let shot = try store.addShot(tempVideo: try tempVideo(), source: .library, frameRate: nil)
        try store.tryDelete(shot)
        XCTAssertTrue(store.shots.isEmpty)
        XCTAssertTrue(videoFiles().isEmpty)
        XCTAssertTrue(ShotStore(directory: dir).shots.isEmpty)
    }
}
