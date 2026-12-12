import AVFoundation
import AVKit
import SwiftUI

struct ShotDetailView: View {
    @EnvironmentObject private var store: ShotStore
    @EnvironmentObject private var bag: BagStore
    @EnvironmentObject private var profileStore: ProfileStore
    @EnvironmentObject private var sims: SimStore
    @AppStorage("sendFramesToCoach") private var sendFrames = true
    let shotID: UUID

    @State private var player = AVPlayer()
    @State private var rate: Float = 0.25
    @State private var errorMessage: String?

    private var shot: ShotRecord? { store.shot(id: shotID) }

    var body: some View {
        Group {
            if let shot {
                content(shot)
            } else {
                ContentUnavailableView("找不到這筆紀錄", systemImage: "questionmark.video")
            }
        }
        .navigationTitle(shot?.setup.club ?? "揮桿")
        .navigationBarTitleDisplayMode(.inline)
        .onAppear {
            if let shot, player.currentItem == nil {
                player.replaceCurrentItem(with: AVPlayerItem(url: store.videoURL(for: shot)))
            }
        }
        .onDisappear { player.pause() }
        .alert("發生問題", isPresented: Binding(get: { errorMessage != nil }, set: { if !$0 { errorMessage = nil } })) {
            Button("好", role: .cancel) {}
        } message: {
            Text(errorMessage ?? "")
        }
    }

    @ViewBuilder
    private func content(_ shot: ShotRecord) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                VideoPlayer(player: player)
                    .frame(height: 420)
                    .clipShape(RoundedRectangle(cornerRadius: 16))

                PlaybackControls(player: player, rate: $rate)

                infoCard(shot)

                if store.analyzing.contains(shot.id) {
                    ProgressView(value: store.analysisProgress[shot.id] ?? 0) {
                        Text("本機姿勢分析中…")
                    }
                } else {
                    Button {
                        Task { await runAnalysis() }
                    } label: {
                        Label(shot.metrics == nil ? "分析揮桿" : "重新分析", systemImage: "figure.golf")
                            .frame(maxWidth: .infinity, minHeight: 44)
                    }
                    .buttonStyle(.borderedProminent)
                }

                if let metrics = shot.metrics {
                    MetricsCard(metrics: metrics) { time in seek(to: time) }

                    if metrics.hasSwing {
                        SpeedCard(shot: shot,
                                  estimate: SpeedEstimator.estimate(for: shot, videos: store.shots, sims: sims.sessions),
                                  sessions: SpeedEstimator.linkableSessions(club: shot.setup.club, sims: sims.sessions)) { link in
                            var updated = shot
                            updated.simLink = link
                            store.update(updated)
                        }
                    }

                    coachSection(shot, metrics: metrics)
                }
            }
            .padding()
        }
    }

    private func infoCard(_ shot: ShotRecord) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("\(shot.setup.handedness.label)・\(shot.setup.cameraAngle.label)・目標：\(shot.setup.goal)")
                .font(.subheadline)
            HStack {
                Text(shot.source.label)
                if let fps = shot.recordedFrameRate { Text("・\(Int(fps)) fps") }
            }
            .font(.caption).foregroundStyle(.secondary)

            if shot.source == .library {
                Picker("影片速度", selection: Binding(
                    get: { shot.playbackSpeed },
                    set: { newValue in
                        var updated = shot
                        updated.playbackSpeed = newValue
                        store.update(updated)
                    })) {
                    ForEach(PlaybackSpeed.allCases) { Text($0.label).tag($0) }
                }
                .pickerStyle(.segmented)
                Text("相簿裡的慢動作影片若已放慢，請選對倍率，節奏秒數才會正確。改完請重新分析。")
                    .font(.caption).foregroundStyle(.secondary)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding()
        .background(Color(.secondarySystemBackground), in: RoundedRectangle(cornerRadius: 14))
    }

    @ViewBuilder
    private func coachSection(_ shot: ShotRecord, metrics: SwingMetrics) -> some View {
        if let coach = shot.coach {
            CoachCard(feedback: coach)
        }
        if store.coaching.contains(shot.id) {
            HStack(spacing: 12) {
                ProgressView()
                Text("AI 教練判斷中，約需 10–60 秒…").font(.subheadline)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding()
        } else if metrics.hasSwing {
            Button {
                Task { await runCoach() }
            } label: {
                Label(shot.coach == nil ? "請 AI 教練判斷" : "請 AI 教練重新判斷", systemImage: "sparkles")
                    .frame(maxWidth: .infinity, minHeight: 44)
            }
            .buttonStyle(.bordered)
            Text(sendFrames ? "會傳送 4 張關鍵畫格與分析數據給 Claude。可在「設定」改成只傳數據。"
                            : "只傳送分析數據，不傳畫格。")
                .font(.caption).foregroundStyle(.secondary)
        }
    }

    private func runAnalysis() async {
        do {
            try await store.analyze(shotID)
        } catch is CancellationError {
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    private func runCoach() async {
        do {
            try await store.askCoach(shotID, sendFrames: sendFrames, equipment: store.shot(id: shotID).flatMap { bag.club(for: $0.setup.club) },
                                     background: PlayerBackground.current(profile: profileStore.profile, sims: sims.sessions, videos: store.shots))
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    private func seek(to time: Double) {
        player.pause()
        player.seek(to: CMTime(seconds: time, preferredTimescale: 600), toleranceBefore: .zero, toleranceAfter: .zero)
    }
}

struct PlaybackControls: View {
    let player: AVPlayer
    @Binding var rate: Float

    var body: some View {
        HStack(spacing: 12) {
            Button { step(-1) } label: { Image(systemName: "backward.frame").frame(width: 44, height: 44) }
                .accessibilityLabel("上一格")
            Button {
                if player.rate == 0 { player.playImmediately(atRate: rate) } else { player.pause() }
            } label: {
                Image(systemName: "playpause.fill").frame(width: 44, height: 44)
            }
            .accessibilityLabel("慢放或暫停")
            Button { step(1) } label: { Image(systemName: "forward.frame").frame(width: 44, height: 44) }
                .accessibilityLabel("下一格")
            Spacer()
            Picker("速度", selection: $rate) {
                Text("0.1×").tag(Float(0.1))
                Text("0.25×").tag(Float(0.25))
                Text("0.5×").tag(Float(0.5))
                Text("1×").tag(Float(1))
            }
            .pickerStyle(.menu)
        }
        .buttonStyle(.bordered)
    }

    private func step(_ count: Int) {
        player.pause()
        player.currentItem?.step(byCount: count)
    }
}

struct MetricsCard: View {
    let metrics: SwingMetrics
    let onSeek: (Double) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("動作階段（點選跳到該畫格）").font(.headline)
            HStack {
                phaseButton("準備", metrics.phases.address)
                phaseButton("上桿頂點", metrics.phases.top)
                phaseButton("擊球", metrics.phases.impact)
                phaseButton("收桿", metrics.phases.finish)
            }

            Divider()
            row("上桿時間", metrics.backswingSeconds.map { String(format: "%.2f 秒", $0) })
            row("下桿時間", metrics.downswingSeconds.map { String(format: "%.2f 秒", $0) })
            row("節奏比", metrics.tempoRatio.map { String(format: "%.1f : 1", $0) })
            row("軀幹角度（準備→擊球）", tilt)
            row("頭部位移（軀幹長度比例）", metrics.headShiftX.map { x in
                String(format: "水平 %+.2f・垂直 %+.2f", x, metrics.headShiftY ?? 0)
            })
            row("有效偵測畫格", "\(Int(metrics.validFrameRatio * 100))%")

            if !metrics.issues.isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    ForEach(metrics.issues, id: \.self) { issue in
                        Label(issue, systemImage: "exclamationmark.triangle")
                            .font(.footnote)
                            .foregroundStyle(Theme.amber)
                    }
                }
            }
            Text("數據來源：手機本機姿勢偵測（2D）。桿面角、桿頭路徑與球路需另外由模擬器或球路追蹤取得。")
                .font(.caption2).foregroundStyle(.secondary)
        }
        .padding()
        .background(Color(.secondarySystemBackground), in: RoundedRectangle(cornerRadius: 14))
    }

    private var tilt: String? {
        guard let a = metrics.torsoTiltAddress else { return nil }
        if let i = metrics.torsoTiltImpact { return String(format: "%.0f° → %.0f°", a, i) }
        return String(format: "%.0f°", a)
    }

    private func phaseButton(_ title: String, _ time: Double?) -> some View {
        Button {
            if let time { onSeek(time) }
        } label: {
            VStack(spacing: 2) {
                Text(title).font(.caption.weight(.semibold))
                Text(time.map { String(format: "%.2fs", $0) } ?? "—").font(.caption2.monospacedDigit())
            }
            .frame(maxWidth: .infinity, minHeight: 44)
        }
        .buttonStyle(.bordered)
        .disabled(time == nil)
    }

    private func row(_ title: String, _ value: String?) -> some View {
        HStack {
            Text(title).foregroundStyle(.secondary)
            Spacer()
            Text(value ?? "無法計算").monospacedDigit()
        }
        .font(.subheadline)
    }
}

struct CoachCard: View {
    let feedback: CoachFeedback

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text("主要現象").font(.caption.weight(.bold)).foregroundStyle(Theme.amber)
                Spacer()
                Text("AI 教練判斷")
                    .font(.caption2.weight(.bold))
                    .padding(.horizontal, 8).padding(.vertical, 3)
                    .background(Color.primary, in: Capsule())
                    .foregroundStyle(Color(.systemBackground))
            }
            Text(feedback.headline).font(.title3.weight(.bold))

            VStack(alignment: .leading, spacing: 4) {
                ForEach(feedback.evidence, id: \.self) { Text("・\($0)").font(.subheadline) }
            }

            Divider()
            labeled("下一組", feedback.drill)
            labeled("複測", feedback.retestMetric)

            if feedback.needsReshoot, !feedback.reshootReason.isEmpty {
                Label(feedback.reshootReason, systemImage: "camera.badge.ellipsis")
                    .font(.footnote)
                    .padding(10)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(Theme.amberBackground, in: RoundedRectangle(cornerRadius: 10))
            }
            if !feedback.dataGaps.isEmpty {
                Text("這次無法判斷：" + feedback.dataGaps.joined(separator: "、"))
                    .font(.caption).foregroundStyle(.secondary)
            }
            Text(feedback.confidenceLabel).font(.caption).foregroundStyle(.secondary)
        }
        .padding()
        .background(Color(.systemBackground), in: RoundedRectangle(cornerRadius: 16))
        .overlay(RoundedRectangle(cornerRadius: 16).stroke(Color(.separator)))
    }

    private func labeled(_ title: String, _ text: String) -> some View {
        HStack(alignment: .top, spacing: 12) {
            Text(title).font(.subheadline).foregroundStyle(.secondary).frame(width: 48, alignment: .leading)
            Text(text).font(.subheadline)
        }
    }
}
