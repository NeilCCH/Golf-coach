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
    @State private var rate: Float = 1
    @State private var errorMessage: String?
    @State private var preparingShare = false
    @State private var copiedPrompt = false
    @State private var shareItems: ShareItems?
    @State private var videoSeconds: Double?
    /// 影片轉正後的寬高，用來把球路線對準畫面
    @State private var videoSize: CGSize?
    /// 球路線：拖拉時先改畫面，放開才存檔
    @State private var tracerDraft: BallTracer?
    @State private var tracerMode: TracerMode?
    @State private var exportingTracer = false
    @State private var tracerVideo: IdentifiedURL?
    @Environment(\.dismiss) private var dismiss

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
        .task(id: shotID) {
            guard let shot else { return }
            tracerDraft = shot.tracer
            tracerMode = nil
            let asset = AVURLAsset(url: store.videoURL(for: shot))
            videoSeconds = try? await asset.load(.duration).seconds
            if let track = try? await asset.loadTracks(withMediaType: .video).first,
               let loaded = try? await track.load(.naturalSize, .preferredTransform) {
                let oriented = loaded.0.applying(loaded.1)
                videoSize = CGSize(width: abs(oriented.width), height: abs(oriented.height))
            }
        }
        .onDisappear { player.pause() }
        .sheet(item: $shareItems) { ActivityView(items: $0.items) }
        .sheet(item: $tracerVideo) { ActivityView(items: [$0.url]) }
        .alert("發生問題", isPresented: Binding(get: { errorMessage != nil }, set: { if !$0 { errorMessage = nil } })) {
            Button("好", role: .cancel) {}
        } message: {
            Text(errorMessage ?? "")
        }
    }

    private func saveTracer(_ tracer: BallTracer?) {
        tracerDraft = tracer
        guard var updated = shot else { return }
        updated.tracer = tracer
        store.update(updated)
    }

    private func exportTracerVideo(_ shot: ShotRecord, tracer: BallTracer) {
        player.pause()
        exportingTracer = true
        let source = store.videoURL(for: shot)
        Task {
            defer { exportingTracer = false }
            do {
                let url = try await TracerVideoExporter.export(shot: shot, tracer: tracer, source: source)
                tracerVideo = IdentifiedURL(url: url)
            } catch {
                errorMessage = error.localizedDescription
            }
        }
    }

    private func chooseTracerMode(_ mode: TracerMode?) {
        tracerMode = mode
        guard mode != nil else { return }
        player.pause()
        // 停在擊球前一點，球還在地上，比較好點
        if let impact = shot?.metrics?.phases.impact {
            seek(to: max(0, impact - 0.02))
        }
    }

    @ViewBuilder
    private func content(_ shot: ShotRecord) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                VideoPlayer(player: player)
                    .frame(height: 420)
                    .overlay {
                        if let tracer = tracerDraft {
                            TracerOverlay(player: player, shot: shot, tracer: tracer, videoSize: videoSize, mode: tracerMode,
                                          onDraft: { tracerDraft = $0 }, onCommit: { saveTracer($0) })
                        }
                    }
                    .clipShape(RoundedRectangle(cornerRadius: 16))

                PlaybackControls(player: player, rate: $rate)

                TracerCard(shot: shot, tracer: tracerDraft, mode: tracerMode,
                           onMode: { chooseTracerMode($0) }, onSave: { saveTracer($0) },
                           videoURL: store.videoURL(for: shot))

                // 匯出帶球路線的影片，分享到 IG、Threads、Line
                if let tracer = tracerDraft, tracerMode == nil {
                    if exportingTracer {
                        ProgressView { Text("匯出帶球路線的影片中…") }
                            .frame(maxWidth: .infinity, minHeight: 44)
                    } else {
                        Button {
                            exportTracerVideo(shot, tracer: tracer)
                        } label: {
                            Label("匯出帶球路線的影片", systemImage: "square.and.arrow.up")
                                .frame(maxWidth: .infinity, minHeight: 44)
                        }
                        .buttonStyle(.borderedProminent)
                    }
                }

                infoCard(shot)

                // 自填設備數據：匯入影片時就能填，不用等分析跑完
                DeviceTempoCard(shot: shot, videos: store.shots) { t in
                    guard var updated = store.shot(id: shot.id) else { return }
                    updated.deviceTempo = t
                    store.update(updated)
                }

                // 長影片：自動找出每一次揮桿，切成一球一筆
                if let seconds = videoSeconds, seconds * shot.playbackSpeed.timeScale > SwingSplit.suggestSeconds {
                    SplitCard(shot: shot, videoURL: store.videoURL(for: shot)) { _ in
                        player.pause()
                        dismiss()
                    }
                }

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
                    if (metrics.analyzerVersion ?? 1) < SwingAnalyzer.version && !store.analyzing.contains(shot.id) {
                        Label(SwingAnalyzer.hasCurrentTempo(metrics)
                              ? "分析方法已更新：重新分析後會記錄準備站姿，用來猜你拿的是木桿還是鐵桿。按上方「重新分析」即可。"
                              : "分析方法已更新（上桿／下桿時間判斷更準、加入桿速估計），請按上方「重新分析」。",
                              systemImage: "arrow.clockwise")
                            .font(.footnote).foregroundStyle(SwingAnalyzer.hasCurrentTempo(metrics) ? Color.secondary : Theme.amber)
                    }
                    let tempo = TempoCorrection.effective(shot, videos: store.shots)
                    MetricsCard(metrics: metrics, tempo: tempo, cameraAngle: shot.setup.cameraAngle) { time in seek(to: time) }
                    ClubCheckCard(shot: shot, videos: store.shots) { club in
                        var updated = shot
                        if let club { updated.setup.club = club }
                        updated.clubChecked = true
                        store.update(updated)
                    }

                    if metrics.hasSwing {
                        SpeedCard(shot: shot,
                                  estimate: SpeedEstimator.estimate(for: shot, videos: store.shots, sims: sims.sessions, profileDriverCarry: profileStore.profile?.driverCarry),
                                  sessions: SpeedEstimator.linkableSessions(club: shot.setup.club, sims: sims.sessions),
                                  onClub: { club in
                                      var updated = shot
                                      updated.setup.club = club
                                      store.update(updated)
                                  }) { link in
                            var updated = shot
                            updated.simLink = link
                            store.update(updated)
                        }
                    }

                    coachSection(shot, metrics: TempoCorrection.coachMetrics(metrics, tempo))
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
        CoachCard(feedback: RuleCoach.feedback(setup: shot.setup, metrics: metrics, simLink: shot.simLink),
                  badge: "本機規則判斷・離線")

        if let coach = shot.coach {
            CoachCard(feedback: coach, badge: "AI 教練判斷")
        }

        if metrics.hasSwing {
            VStack(alignment: .leading, spacing: 10) {
                Text("問 AI 教練").font(.headline)
                Text("把這一球的數據\(sendFrames ? "和 4 張關鍵畫格" : "")丟給你自己的 Claude、ChatGPT 或 Gemini App，用你原本的訂閱，不用 API Key。")
                    .font(.caption).foregroundStyle(.secondary)
                HStack {
                    Button {
                        Task { await prepareShare(shot, metrics: metrics) }
                    } label: {
                        Label(preparingShare ? "準備中…" : "分享給我的 AI", systemImage: "square.and.arrow.up")
                            .frame(maxWidth: .infinity, minHeight: 44)
                    }
                    .buttonStyle(.borderedProminent)
                    .disabled(preparingShare)
                    Button {
                        UIPasteboard.general.string = shareText(shot, metrics: metrics, frameCount: 0)
                        copiedPrompt = true
                    } label: {
                        Label(copiedPrompt ? "已複製" : "複製文字", systemImage: "doc.on.doc")
                            .frame(maxWidth: .infinity, minHeight: 44)
                    }
                    .buttonStyle(.bordered)
                }

                if hasAPIKey {
                    if store.coaching.contains(shot.id) {
                        HStack(spacing: 12) {
                            ProgressView()
                            Text("AI 教練判斷中，約需 10–60 秒…").font(.subheadline)
                        }
                    } else {
                        Button {
                            Task { await runCoach() }
                        } label: {
                            Label(shot.coach == nil ? "在 App 內請 Claude 判斷" : "在 App 內請 Claude 重新判斷", systemImage: "sparkles")
                                .frame(maxWidth: .infinity, minHeight: 44)
                        }
                        .buttonStyle(.bordered)
                        Text("使用你在「設定」填的 API Key，結果會存在這支影片。")
                            .font(.caption2).foregroundStyle(.secondary)
                    }
                } else {
                    Text("選配：在「設定」填 Claude API Key，就能直接在 App 內判斷並保存結果。")
                        .font(.caption2).foregroundStyle(.secondary)
                }
            }
            .padding()
            .background(Color(.secondarySystemBackground), in: RoundedRectangle(cornerRadius: 14))
        }
    }

    /// 球友背景：這一球節奏的來源另外放在這一球的數據旁邊；歷史平均只當「你平常的節奏」比較快慢
    private func background(for shot: ShotRecord) -> PlayerBackground {
        var b = PlayerBackground.current(profile: profileStore.profile, sims: sims.sessions, videos: store.shots, withTempo: false)
        let tempo = TempoCorrection.effective(shot, videos: store.shots)
        b.shotTempo = TempoCorrection.shotLines(shot, tempo)
        b.tempoHistory = TempoCorrection.historyLines(shot, tempo, videos: store.shots)
        return b
    }

    private var hasAPIKey: Bool { !KeychainStore.loadAPIKey().isEmpty }

    private func shareText(_ shot: ShotRecord, metrics: SwingMetrics, frameCount: Int) -> String {
        SharePrompt.text(setup: shot.setup, metrics: metrics, playbackSpeed: shot.playbackSpeed, frameCount: frameCount,
                         equipment: bag.club(for: shot.setup.club),
                         background: background(for: shot),
                         simLink: shot.simLink)
    }

    /// 文字＋畫格一起丟到分享選單；很多 App 收圖時會丟掉文字，所以也先複製到剪貼簿
    private func prepareShare(_ shot: ShotRecord, metrics: SwingMetrics) async {
        preparingShare = true
        defer { preparingShare = false }
        var images: [UIImage] = []
        if sendFrames {
            let times = [metrics.phases.address, metrics.phases.top, metrics.phases.impact, metrics.phases.finish].compactMap { $0 }
            if let jpegs = try? await KeyframeExtractor.jpegs(from: store.videoURL(for: shot), times: times) {
                images = jpegs.compactMap { UIImage(data: $0) }
            }
        }
        let text = shareText(shot, metrics: metrics, frameCount: images.count)
        UIPasteboard.general.string = text
        shareItems = ShareItems(items: [text] + images)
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
            guard let shot = store.shot(id: shotID), let metrics = shot.metrics else { return }
            let tempo = TempoCorrection.effective(shot, videos: store.shots)
            try await store.askCoach(shotID, sendFrames: sendFrames, equipment: bag.club(for: shot.setup.club),
                                     background: background(for: shot),
                                     metricsOverride: TempoCorrection.coachMetrics(metrics, tempo))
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
            .accessibilityLabel("播放或暫停")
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
    var tempo: TempoCorrection.Effective? = nil
    var cameraAngle: CameraAngle = .downTheLine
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
            row("上桿時間", (tempo?.backswing ?? metrics.backswingSeconds).map { String(format: "%.2f 秒", $0) })
            row("下桿時間", (tempo?.downswing ?? metrics.downswingSeconds).map { String(format: "%.2f 秒", $0) })
            row("節奏比", (tempo?.ratio ?? metrics.tempoRatio).map { String(format: "%.1f : 1", $0) })
            HStack {
                Text("節奏來源")
                Spacer()
                Text(tempo?.source == .device ? "自填設備數據"
                     : tempo?.source == .corrected ? "影片估計（已依 \(tempo?.pairs ?? 0) 球設備數據校正）" : "影片估計")
            }
            .font(.caption).foregroundStyle(.secondary)
            row("軀幹角度（準備→擊球）", tilt)
            row("頭部位移（準備→擊球）", metrics.headShiftX.map { "約 " + BodyUnits.shiftText(x: $0, y: metrics.headShiftY) })
            if cameraAngle == .faceOn, let stance = metrics.addressStance {
                row("準備站寬", String(format: "約肩寬的 %.1f 倍", stance))
            }
            if cameraAngle == .downTheLine, let reach = metrics.addressReach {
                row("準備時雙手離骨盆", "約 \(BodyUnits.cm(reach)) 公分")
            }
            row("有效偵測畫格", "\(Int(metrics.validFrameRatio * 100))%")

            let issues = metrics.issues.filter { tempo?.source != .device || !TempoCorrection.isTempoIssue($0) }
            if !issues.isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    ForEach(issues, id: \.self) { issue in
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

/// 分享選單要分享的東西（文字＋圖片）
struct ShareItems: Identifiable {
    let id = UUID()
    let items: [Any]
}

struct ActivityView: UIViewControllerRepresentable {
    let items: [Any]
    func makeUIViewController(context: Context) -> UIActivityViewController {
        UIActivityViewController(activityItems: items, applicationActivities: nil)
    }
    func updateUIViewController(_ controller: UIActivityViewController, context: Context) {}
}

struct CoachCard: View {
    let feedback: CoachFeedback
    var badge = "AI 教練判斷"

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text("主要現象").font(.caption.weight(.bold)).foregroundStyle(Theme.amber)
                Spacer()
                Text(badge)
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
