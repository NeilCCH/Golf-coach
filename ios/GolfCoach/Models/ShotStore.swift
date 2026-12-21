import AVFoundation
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
    /// 存檔失敗時給畫面顯示的訊息；記憶體中的資料不會改動
    @Published var saveError: String?

    /// 寫入紀錄檔；測試時可換成會失敗的版本做故障注入
    var writeIndex: (Data, URL) throws -> Void = { data, url in try data.write(to: url, options: .atomic) }

    private let fileManager = FileManager.default
    private let documents: URL
    private let videosDirectory: URL
    private let shotsFile: URL
    private static let setupKey = "lastShotSetup"

    /// - Parameter directory: 存放資料的資料夾；沒給就用 App 的 Documents（測試時給暫存資料夾）
    init(directory: URL? = nil) {
        documents = directory ?? fileManager.urls(for: .documentDirectory, in: .userDomainMask)[0]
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
        var next = shots
        next.insert(record, at: 0)
        do {
            try persist(next)
        } catch {
            // 紀錄檔寫不進去：把影片搬回原處，不留下沒有紀錄的影片
            try? fileManager.moveItem(at: destination, to: tempVideo)
            throw error
        }
        shots = next
        return record
    }

    /// 更新一筆紀錄；寫檔成功才改記憶體，失敗時丟出錯誤
    func tryUpdate(_ shot: ShotRecord) throws {
        guard let index = shots.firstIndex(where: { $0.id == shot.id }) else { return }
        var next = shots
        next[index] = shot
        try persist(next)
        shots = next
    }

    /// 畫面用：失敗時不改資料，改由 saveError 提示
    func update(_ shot: ShotRecord) {
        do { try tryUpdate(shot) } catch { saveError = Self.message(error) }
    }

    /// 先更新紀錄檔，成功後才刪影片；紀錄檔寫不進去時紀錄和影片都保留
    func tryDelete(_ shot: ShotRecord) throws {
        var next = shots
        next.removeAll { $0.id == shot.id }
        try persist(next)
        shots = next
        // 紀錄已經移除；影片刪不掉只會多佔空間，不影響資料一致
        try? fileManager.removeItem(at: videoURL(for: shot))
    }

    func delete(_ shot: ShotRecord) {
        do { try tryDelete(shot) } catch { saveError = Self.message(error) }
    }

    // MARK: 自動剪球

    /// 把一段長影片切成多球：每球各自匯出一個影片檔，一次寫進紀錄檔，成功後才刪原本的長影片。
    /// 任何一步失敗都會清掉已匯出的片段，原本的紀錄和影片不動。
    @discardableResult
    func split(_ shotID: UUID, swings: [SwingSplit.Candidate]) async throws -> [ShotRecord] {
        guard let original = shot(id: shotID), !swings.isEmpty else { return [] }
        let source = videoURL(for: original)
        let ext = source.pathExtension.isEmpty ? "mov" : source.pathExtension
        var exported: [URL] = []
        do {
            var names: [String] = []
            for swing in swings {
                let name = "\(UUID().uuidString).\(ext)"
                let url = videosDirectory.appendingPathComponent(name)
                try await Self.exportClip(from: source, to: url, start: swing.start, end: swing.end)
                exported.append(url)
                names.append(name)
            }
            let clips = Self.clipRecords(from: original, swings: swings, fileNames: names)
            guard let index = shots.firstIndex(where: { $0.id == shotID }) else { throw CocoaError(.fileNoSuchFile) }
            var next = shots
            next.remove(at: index)
            next.append(contentsOf: clips)
            next.sort { $0.createdAt > $1.createdAt }
            try persist(next)
            shots = next
            try? fileManager.removeItem(at: source)
            return clips
        } catch {
            for url in exported { try? fileManager.removeItem(at: url) }
            throw error
        }
    }

    /// 切出來的每一球：時間＝原影片時間＋片段起點，沿用球桿、來源、慢動作設定；分析數據要重跑
    nonisolated static func clipRecords(from original: ShotRecord, swings: [SwingSplit.Candidate], fileNames: [String]) -> [ShotRecord] {
        zip(swings, fileNames).map { swing, name in
            var clip = ShotRecord(videoFileName: name, source: original.source, setup: original.setup,
                                  playbackSpeed: original.playbackSpeed, recordedFrameRate: original.recordedFrameRate)
            clip.createdAt = original.createdAt.addingTimeInterval(swing.start)
            return clip
        }
    }

    private nonisolated static func exportClip(from source: URL, to destination: URL, start: Double, end: Double) async throws {
        let asset = AVURLAsset(url: source)
        guard let session = AVAssetExportSession(asset: asset, presetName: AVAssetExportPresetPassthrough) else {
            throw CocoaError(.fileWriteUnknown)
        }
        session.outputURL = destination
        session.outputFileType = destination.pathExtension.lowercased() == "mp4" ? .mp4 : .mov
        session.timeRange = CMTimeRange(start: CMTime(seconds: start, preferredTimescale: 600),
                                        end: CMTime(seconds: end, preferredTimescale: 600))
        await session.export()
        if session.status != .completed {
            throw session.error ?? CocoaError(.fileWriteUnknown)
        }
    }

    static func message(_ error: Error) -> String {
        "儲存失敗，手機空間可能不足，這次的變更沒有存起來。（\(error.localizedDescription)）"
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
        try tryUpdate(updated)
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
        try tryUpdate(updated)
    }

    // MARK: 存檔

    private func load() {
        guard let data = try? Data(contentsOf: shotsFile),
              let decoded = try? JSONDecoder().decode([ShotRecord].self, from: data) else { return }
        shots = decoded
    }

    /// 把整份紀錄寫進紀錄檔；編碼或寫入失敗都會丟出錯誤
    private func persist(_ list: [ShotRecord]) throws {
        let data = try JSONEncoder().encode(list)
        try writeIndex(data, shotsFile)
    }

    private func saveSetup() {
        if let data = try? JSONEncoder().encode(setup) {
            UserDefaults.standard.set(data, forKey: Self.setupKey)
        }
    }
}
