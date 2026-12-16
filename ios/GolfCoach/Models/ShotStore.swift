import Foundation
import SwiftUI

/// 揮桿紀錄存在本機：影片放 Documents/Videos，紀錄存成 shots.json。
@MainActor
final class ShotStore: ObservableObject {
    @Published private(set) var shots: [ShotRecord] = []
    @Published var setup: ShotSetup {
        didSet { saveSetup() }
    }
    @Published var analyzing: Set<UUID> = []
    @Published var analysisProgress: [UUID: Double] = [:]
    @Published var coaching: Set<UUID> = []

    private let fileManager = FileManager.default
    private let documents: URL
    private let videosDirectory: URL
    private let shotsFile: URL
    private static let setupKey = "lastShotSetup"

    init() {
        documents = fileManager.urls(for: .documentDirectory, in: .userDomainMask)[0]
        videosDirectory = documents.appendingPathComponent("Videos", isDirectory: true)
        shotsFile = documents.appendingPathComponent("shots.json")
        try? fileManager.createDirectory(at: videosDirectory, withIntermediateDirectories: true)

        if let data = UserDefaults.standard.data(forKey: Self.setupKey),
           let saved = try? JSONDecoder().decode(ShotSetup.self, from: data) {
            setup = saved
        } else {
            setup = ShotSetup()
        }
        load()
    }

    func videoURL(for shot: ShotRecord) -> URL {
        videosDirectory.appendingPathComponent(shot.videoFileName)
    }

    func shot(id: UUID) -> ShotRecord? {
        shots.first { $0.id == id }
    }

    /// 把錄好或匯入的暫存影片搬進 App 資料夾，建立一筆紀錄。
    @discardableResult
    func addShot(tempVideo: URL, source: VideoSource, frameRate: Double?) throws -> ShotRecord {
        let ext = tempVideo.pathExtension.isEmpty ? "mov" : tempVideo.pathExtension
        let fileName = "\(UUID().uuidString).\(ext)"
        let destination = videosDirectory.appendingPathComponent(fileName)
        try fileManager.moveItem(at: tempVideo, to: destination)
        let record = ShotRecord(videoFileName: fileName, source: source, setup: setup, recordedFrameRate: frameRate)
        shots.insert(record, at: 0)
        save()
        return record
    }

    func update(_ shot: ShotRecord) {
        guard let index = shots.firstIndex(where: { $0.id == shot.id }) else { return }
        shots[index] = shot
        save()
    }

    func delete(_ shot: ShotRecord) {
        try? fileManager.removeItem(at: videoURL(for: shot))
        shots.removeAll { $0.id == shot.id }
        save()
    }

    // MARK: 分析

    /// - Parameter keepCoach: 批次重新分析舊影片時保留 AI 教練的結果，只更新分析數據
    func analyze(_ shotID: UUID, keepCoach: Bool = false) async throws {
        guard let shot = shot(id: shotID) else { return }
        analyzing.insert(shotID)
        analysisProgress[shotID] = 0
        defer {
            analyzing.remove(shotID)
            analysisProgress[shotID] = nil
        }
        let url = videoURL(for: shot)
        let timeScale = shot.playbackSpeed.timeScale
        let metrics = try await Task.detached(priority: .userInitiated) {
            let sequence = try await PoseExtractor.extract(from: url) { value in
                Task { @MainActor [weak self] in self?.analysisProgress[shotID] = value }
            }
            return SwingAnalyzer.analyze(sequence, timeScale: timeScale)
        }.value

        guard var updated = self.shot(id: shotID) else { return }
        updated.metrics = metrics
        if !keepCoach {
            updated.coach = nil
            updated.coachedAt = nil
        }
        update(updated)
    }

    /// - Parameter metricsOverride: 給教練的數據（例如節奏換成自填設備數據）；沒給就用分析結果
    func askCoach(_ shotID: UUID, sendFrames: Bool, equipment: BagClub? = nil,
                  background: PlayerBackground? = nil, metricsOverride: SwingMetrics? = nil) async throws {
        guard let shot = shot(id: shotID), let metrics = metricsOverride ?? shot.metrics else { return }
        coaching.insert(shotID)
        defer { coaching.remove(shotID) }

        var keyframes: [CoachKeyframe] = []
        if sendFrames {
            let phases: [(String, Double?)] = [
                ("準備", metrics.phases.address),
                ("上桿頂點", metrics.phases.top),
                ("擊球附近", metrics.phases.impact),
                ("收桿", metrics.phases.finish),
            ]
            let available = phases.compactMap { label, time in time.map { (label, $0) } }
            let jpegs = try await KeyframeExtractor.jpegs(from: videoURL(for: shot), times: available.map(\.1))
            keyframes = zip(available, jpegs).map { CoachKeyframe(label: $0.0, videoTime: $0.1, jpeg: $1) }
        }

        let client = AICoachClient(apiKey: KeychainStore.loadAPIKey())
        let feedback = try await client.review(setup: shot.setup, metrics: metrics,
                                               playbackSpeed: shot.playbackSpeed, keyframes: keyframes,
                                               equipment: equipment, background: background, simLink: shot.simLink)
        guard var updated = self.shot(id: shotID) else { return }
        updated.coach = feedback
        updated.coachedAt = Date()
        update(updated)
    }

    // MARK: 存檔

    private func load() {
        guard let data = try? Data(contentsOf: shotsFile),
              let decoded = try? JSONDecoder().decode([ShotRecord].self, from: data) else { return }
        shots = decoded
    }

    private func save() {
        guard let data = try? JSONEncoder().encode(shots) else { return }
        try? data.write(to: shotsFile, options: .atomic)
    }

    private func saveSetup() {
        if let data = try? JSONEncoder().encode(setup) {
            UserDefaults.standard.set(data, forKey: Self.setupKey)
        }
    }
}
