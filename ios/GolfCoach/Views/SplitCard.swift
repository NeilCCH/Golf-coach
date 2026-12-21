import AVFoundation
import SwiftUI
import UIKit

/// 長影片的「自動剪球」：找出每一次揮桿，球友取消試揮後切成一球一筆紀錄。
struct SplitCard: View {
    let shot: ShotRecord
    let videoURL: URL
    /// 切好後通知畫面（例如離開這筆已不存在的紀錄）
    var onDone: ([ShotRecord]) -> Void

    @EnvironmentObject private var store: ShotStore

    private struct Found: Identifiable {
        var swing: SwingSplit.Candidate
        var thumb: UIImage?
        var keep = true
        var id: Double { swing.id }
    }

    private enum Phase {
        case idle
        case scanning(Double)
        case review([Found])
        case splitting
    }

    @State private var phase: Phase = .idle
    @State private var message: String?
    @State private var task: Task<Void, Never>?

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Label("自動剪球", systemImage: "scissors").font(.headline)
            switch phase {
            case .idle:
                Text("這段影片比較長，可以自動找出每一次揮桿，切成一球一筆紀錄，再各自分析。")
                    .font(.footnote).foregroundStyle(.secondary)
                if let message {
                    Text(message).font(.footnote).foregroundStyle(Theme.amber)
                }
                Button {
                    scan()
                } label: {
                    Label("找出每一次揮桿", systemImage: "magnifyingglass").frame(maxWidth: .infinity, minHeight: 44)
                }
                .buttonStyle(.bordered)
            case .scanning(let value):
                ProgressView(value: value) { Text("掃描影片中…") }
                Button("取消", role: .cancel) {
                    task?.cancel()
                    phase = .idle
                }
            case .review(let found):
                review(found)
            case .splitting:
                ProgressView { Text("切片中…") }
            }
        }
        .padding()
        .background(Color(.secondarySystemBackground), in: RoundedRectangle(cornerRadius: 14))
        .onDisappear { task?.cancel() }
    }

    @ViewBuilder
    private func review(_ found: [Found]) -> some View {
        let count = found.filter(\.keep).count
        Text("找到 \(found.count) 次揮桿。試揮或不要的請取消勾選。")
            .font(.footnote).foregroundStyle(.secondary)
        ForEach(Array(found.enumerated()), id: \.element.id) { index, item in
            Toggle(isOn: Binding(get: { item.keep }, set: { value in
                guard case .review(var list) = phase else { return }
                list[index].keep = value
                phase = .review(list)
            })) {
                HStack(spacing: 10) {
                    if let thumb = item.thumb {
                        Image(uiImage: thumb).resizable().scaledToFill()
                            .frame(width: 56, height: 72).clipShape(RoundedRectangle(cornerRadius: 8))
                    }
                    VStack(alignment: .leading) {
                        Text("第 \(index + 1) 球")
                        Text("擊球約在 \(timeText(item.swing.impact))")
                            .font(.caption).foregroundStyle(.secondary)
                    }
                }
            }
        }
        HStack {
            Button("重來") { phase = .idle }
                .buttonStyle(.bordered)
            Button {
                split(found.filter(\.keep).map(\.swing))
            } label: {
                Text("切成 \(count) 球").frame(maxWidth: .infinity, minHeight: 44)
            }
            .buttonStyle(.borderedProminent)
            .disabled(count == 0)
        }
    }

    private func timeText(_ seconds: Double) -> String {
        let s = Int(seconds.rounded())
        return String(format: "%d:%02d", s / 60, s % 60)
    }

    private func scan() {
        message = nil
        phase = .scanning(0)
        let url = videoURL
        let scale = shot.playbackSpeed.timeScale
        task = Task {
            do {
                let duration = try await AVURLAsset(url: url).load(.duration).seconds
                // 真實時間每秒 8 格；慢動作影片要多取幾格，最多每秒 30 格
                let sps = min(30, SwingSplit.samplesPerSecond / scale)
                let sequence = try await Task.detached(priority: .userInitiated) {
                    try await PoseExtractor.extract(from: url, samplesPerSecond: sps, maxSeconds: .infinity) { value in
                        Task { @MainActor in
                            if case .scanning = phase { phase = .scanning(value) }
                        }
                    }
                }.value
                try Task.checkCancellation()
                let swings = SwingSplit.find(sequence.frames, duration: duration, timeScale: scale)
                if swings.isEmpty {
                    message = "沒有找到完整的揮桿。請確認全身都在畫面裡、每球之間有站定準備。"
                    phase = .idle
                    return
                }
                let jpegs = (try? await KeyframeExtractor.jpegs(from: url, times: swings.map(\.top), maxDimension: 240)) ?? []
                let found = swings.enumerated().map { i, s in
                    Found(swing: s, thumb: i < jpegs.count ? UIImage(data: jpegs[i]) : nil)
                }
                phase = .review(found)
            } catch is CancellationError {
                phase = .idle
            } catch {
                message = "找揮桿失敗：\(error.localizedDescription)"
                phase = .idle
            }
        }
    }

    private func split(_ swings: [SwingSplit.Candidate]) {
        phase = .splitting
        // 切完這筆紀錄就不在了，畫面會關掉；先把 store 拿出來，背景分析才不會依賴已消失的畫面
        let store = self.store
        let shotID = shot.id
        let onDone = self.onDone
        Task {
            do {
                let clips = try await store.split(shotID, swings: swings)
                onDone(clips)
                // 每一球在背景各自分析
                for clip in clips {
                    try? await store.analyze(clip.id)
                }
            } catch {
                message = "切片失敗，原本的影片沒有變動。（\(error.localizedDescription)）"
                phase = .idle
            }
        }
    }
}
