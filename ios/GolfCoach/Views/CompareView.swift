import AVFoundation
import SwiftUI
import UIKit

/// 兩球並排的路由
struct CompareRoute: Hashable {
    let a: UUID
    let b: UUID
}

/// 只顯示畫面、沒有內建控制列的播放器
private struct PlayerLayerView: UIViewRepresentable {
    let player: AVPlayer

    final class LayerView: UIView {
        override class var layerClass: AnyClass { AVPlayerLayer.self }
        var playerLayer: AVPlayerLayer { layer as! AVPlayerLayer }
    }

    func makeUIView(context: Context) -> LayerView {
        let v = LayerView()
        v.playerLayer.videoGravity = .resizeAspect
        v.playerLayer.player = player
        v.backgroundColor = UIColor(red: 0x0A / 255, green: 0x13 / 255, blue: 0x28 / 255, alpha: 1)
        return v
    }

    func updateUIView(_ uiView: LayerView, context: Context) {
        uiView.playerLayer.player = player
    }
}

/// 兩支影片的同步播放：以 A 為主，B 跟著；時間用「相對於對齊點的真實秒數」
@MainActor
final class ComparePlayers: ObservableObject {
    let a = AVPlayer()
    let b = AVPlayer()
    @Published var durA: Double?
    @Published var durB: Double?
    @Published var t: Double = 0
    @Published var playing = false

    private(set) var sideA: ShotCompare.Side?
    private(set) var sideB: ShotCompare.Side?
    private var observer: Any?

    var range: ShotCompare.Range? {
        guard let sideA, let sideB else { return nil }
        return ShotCompare.syncRange(sideA, sideB)
    }

    func load(_ urlA: URL, _ urlB: URL) async {
        a.replaceCurrentItem(with: AVPlayerItem(url: urlA))
        b.replaceCurrentItem(with: AVPlayerItem(url: urlB))
        a.isMuted = true
        b.isMuted = true
        let da = try? await AVURLAsset(url: urlA).load(.duration)
        let db = try? await AVURLAsset(url: urlB).load(.duration)
        durA = da.map { $0.seconds }
        durB = db.map { $0.seconds }
    }

    /// 換了對齊點：重新設定兩邊，停在對齊點
    func configure(anchorA: Double, anchorB: Double, scaleA: Double, scaleB: Double) {
        guard let durA, let durB else { return }
        sideA = ShotCompare.Side(anchor: anchorA, duration: durA, scale: scaleA)
        sideB = ShotCompare.Side(anchor: anchorB, duration: durB, scale: scaleB)
        seek(0)
    }

    private func time(_ seconds: Double) -> CMTime { CMTime(seconds: max(0, seconds), preferredTimescale: 600) }

    func seek(_ next: Double) {
        guard let sideA, let sideB, let range else { return }
        pause()
        let tt = ShotCompare.clamp(next, range)
        a.seek(to: time(ShotCompare.videoTime(sideA, tt)), toleranceBefore: .zero, toleranceAfter: .zero)
        b.seek(to: time(ShotCompare.videoTime(sideB, tt)), toleranceBefore: .zero, toleranceAfter: .zero)
        t = tt
    }

    func pause() {
        a.pause()
        b.pause()
        playing = false
        if let observer {
            a.removeTimeObserver(observer)
            self.observer = nil
        }
    }

    func play(realRate: Double) {
        guard let sideA, let sideB, let range else { return }
        // 已經在尾端就從頭播
        let start = t >= range.max - 0.01 ? range.min : t
        pause()
        a.seek(to: time(ShotCompare.videoTime(sideA, start)), toleranceBefore: .zero, toleranceAfter: .zero)
        b.seek(to: time(ShotCompare.videoTime(sideB, start)), toleranceBefore: .zero, toleranceAfter: .zero)
        a.playImmediately(atRate: ShotCompare.playbackRate(realRate, sideA))
        b.playImmediately(atRate: ShotCompare.playbackRate(realRate, sideB))
        playing = true
        observer = a.addPeriodicTimeObserver(forInterval: CMTime(value: 1, timescale: 30), queue: .main) { [weak self] now in
            MainActor.assumeIsolated { self?.follow(now.seconds) }
        }
    }

    func setRate(_ realRate: Double) {
        guard playing, let sideA, let sideB else { return }
        a.rate = ShotCompare.playbackRate(realRate, sideA)
        b.rate = ShotCompare.playbackRate(realRate, sideB)
    }

    /// A 播到哪裡，B 就跟到哪裡；差太多才拉回，避免一直跳
    private func follow(_ videoA: Double) {
        guard playing, let sideA, let sideB, let range else { return }
        let now = ShotCompare.alignedTime(sideA, videoA)
        if now >= range.max - 0.001 {
            pause()
            t = range.max
            return
        }
        let want = ShotCompare.videoTime(sideB, now)
        let current = b.currentTime().seconds
        if abs(current - want) > 0.08 / sideB.scale {
            b.seek(to: time(want), toleranceBefore: .zero, toleranceAfter: .zero)
        }
        t = now
    }
}

/// 兩球並排：對齊同一個動作階段，同步播放或逐格看，下面對照數據
struct CompareView: View {
    let aID: UUID
    let bID: UUID

    @EnvironmentObject private var store: ShotStore
    @EnvironmentObject private var sims: SimStore
    @EnvironmentObject private var profileStore: ProfileStore
    @StateObject private var players = ComparePlayers()

    @State private var point: ShotCompare.AlignPoint = .impact
    @State private var manualA: Double = 0
    @State private var manualB: Double = 0
    @State private var rate: Double = 0.25
    @State private var started = false

    var body: some View {
        if let a = store.shot(id: aID), let b = store.shot(id: bID) {
            content(a, b)
        } else {
            Text("找不到這兩球的紀錄，可能已被刪除。").foregroundStyle(.secondary)
        }
    }

    private func anchors(_ a: ShotRecord, _ b: ShotRecord) -> (Double, Double) {
        if point == .manual { return (manualA, manualB) }
        return (ShotCompare.anchor(a, point) ?? 0, ShotCompare.anchor(b, point) ?? 0)
    }

    private func reconfigure(_ a: ShotRecord, _ b: ShotRecord) {
        let (x, y) = anchors(a, b)
        players.configure(anchorA: x, anchorB: y, scaleA: ShotCompare.scale(a), scaleB: ShotCompare.scale(b))
    }

    private func content(_ a: ShotRecord, _ b: ShotRecord) -> some View {
        let diffs = ShotCompare.conditionDiffs(a, b)
        let points = ShotCompare.availablePoints(a, b)
        let step = ShotCompare.frameStep(a, b)
        let range = players.range
        return ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                if !diffs.isEmpty {
                    Text("這兩球的條件不同，比較時要留意：" + diffs.joined(separator: "；"))
                        .font(.footnote)
                        .foregroundStyle(Theme.amber)
                        .padding(10)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(RoundedRectangle(cornerRadius: 10).fill(Theme.amberBackground))
                }

                HStack(spacing: 8) {
                    videoCell("A", a, players.a, color: Theme.brand)
                    videoCell("B", b, players.b, color: Theme.amber)
                }

                VStack(alignment: .leading, spacing: 6) {
                    Text("對齊哪個動作").font(.caption).foregroundStyle(.secondary)
                    HStack(spacing: 6) {
                        ForEach(ShotCompare.AlignPoint.allCases) { p in
                            let on = p == point
                            Button(p.label) { point = p }
                                .font(.subheadline)
                                .padding(.horizontal, 12).padding(.vertical, 8)
                                .foregroundStyle(on ? Color.white : Color.primary)
                                .background(Capsule().fill(on ? Theme.brand : Color(white: 0.93)))
                                .disabled(!points.contains(p))
                                .opacity(points.contains(p) ? 1 : 0.4)
                        }
                    }
                    if points.count < ShotCompare.AlignPoint.allCases.count {
                        Text("灰色的階段有一球沒有分析出來，可以改用手動對齊。").font(.caption2).foregroundStyle(.secondary)
                    }
                }

                if point == .manual {
                    manualCard(a, b, step: step)
                }

                timeline(range: range, step: step)

                rowsCard(a, b)

                HStack {
                    NavigationLink(value: a.id) { Text("看 A 的單球分析").frame(maxWidth: .infinity) }
                    NavigationLink(value: b.id) { Text("看 B 的單球分析").frame(maxWidth: .infinity) }
                }
                .buttonStyle(.bordered)
            }
            .padding()
        }
        .background(Color(.systemGroupedBackground))
        .navigationTitle("兩球並排・\(ClubNames.display(a.setup.club))")
        .navigationBarTitleDisplayMode(.inline)
        .task {
            guard !started else { return }
            started = true
            point = ShotCompare.defaultPoint(a, b)
            manualA = ShotCompare.anchor(a, .impact) ?? ShotCompare.anchor(a, .top) ?? 0
            manualB = ShotCompare.anchor(b, .impact) ?? ShotCompare.anchor(b, .top) ?? 0
            await players.load(store.videoURL(for: a), store.videoURL(for: b))
            reconfigure(a, b)
        }
        .onChange(of: point) { _, _ in reconfigure(a, b) }
        .onChange(of: manualA) { _, _ in reconfigure(a, b) }
        .onChange(of: manualB) { _, _ in reconfigure(a, b) }
        .onDisappear { players.pause() }
    }

    private func videoCell(_ tag: String, _ shot: ShotRecord, _ player: AVPlayer, color: Color) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            PlayerLayerView(player: player)
                .aspectRatio(9.0 / 16.0, contentMode: .fit)
                .clipShape(RoundedRectangle(cornerRadius: 12))
            HStack(spacing: 6) {
                Text(tag).font(.caption.weight(.bold)).foregroundStyle(.white)
                    .frame(width: 22, height: 22)
                    .background(Circle().fill(color))
                Text(shot.createdAt.formatted(date: .omitted, time: .shortened)).font(.caption).foregroundStyle(.secondary)
            }
        }
        .frame(maxWidth: .infinity)
    }

    private func manualCard(_ a: ShotRecord, _ b: ShotRecord, step: Double) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("分別移動 A、B，讓兩邊停在同一個動作（例如上桿頂點），之後就會一起播放。").font(.footnote)
            nudgeRow("A", color: Theme.brand, step: step) { seconds in
                manualA = min(players.durA ?? .infinity, max(0, manualA + seconds / ShotCompare.scale(a)))
            }
            nudgeRow("B", color: Theme.amber, step: step) { seconds in
                manualB = min(players.durB ?? .infinity, max(0, manualB + seconds / ShotCompare.scale(b)))
            }
        }
        .padding(12)
        .background(RoundedRectangle(cornerRadius: 14).fill(Color(.secondarySystemGroupedBackground)))
    }

    private func nudgeRow(_ tag: String, color: Color, step: Double, move: @escaping (Double) -> Void) -> some View {
        HStack(spacing: 6) {
            Text(tag).font(.caption.weight(.bold)).foregroundStyle(.white)
                .frame(width: 22, height: 22)
                .background(Circle().fill(color))
            Button("−0.1 秒") { move(-0.1) }
            Button("−1 格") { move(-step) }
            Button("+1 格") { move(step) }
            Button("+0.1 秒") { move(0.1) }
        }
        .font(.footnote)
        .buttonStyle(.bordered)
    }

    private func timeline(range: ShotCompare.Range?, step: Double) -> some View {
        VStack(spacing: 8) {
            if let range, range.max > range.min {
                Slider(value: Binding(get: { players.t }, set: { players.seek($0) }), in: range.min...range.max)
                    .tint(Theme.brand)
                Text(ShotCompare.timeLabel(players.t, point)).font(.footnote.monospacedDigit())
            } else {
                Text("影片載入中…").font(.footnote).foregroundStyle(.secondary)
            }
            HStack(spacing: 16) {
                Button { players.seek(players.t - step) } label: { Image(systemName: "backward.frame").frame(width: 44, height: 44) }
                    .accessibilityLabel("上一格")
                Button {
                    if players.playing { players.pause() } else { players.play(realRate: rate) }
                } label: {
                    Image(systemName: players.playing ? "pause.fill" : "play.fill").frame(width: 44, height: 44)
                }
                .accessibilityLabel(players.playing ? "暫停" : "一起播放")
                Button { players.seek(players.t + step) } label: { Image(systemName: "forward.frame").frame(width: 44, height: 44) }
                    .accessibilityLabel("下一格")
            }
            .buttonStyle(.bordered)
            .disabled(range == nil)
            HStack {
                Button("回到\(point == .manual ? "對齊點" : point.label)") { players.seek(0) }
                    .disabled(range == nil)
                Spacer()
                Picker("速度", selection: $rate) {
                    Text("0.1×").tag(0.1)
                    Text("0.25×").tag(0.25)
                    Text("0.5×").tag(0.5)
                    Text("1×").tag(1.0)
                }
                .pickerStyle(.menu)
                .onChange(of: rate) { _, r in players.setRate(r) }
            }
            .font(.subheadline)
        }
    }

    private func rowsCard(_ a: ShotRecord, _ b: ShotRecord) -> some View {
        let drive = profileStore.profile?.driverCarry
        let ballA = FiveBall.balls(FiveBall.Group(day: a.createdAt, club: a.setup.club, shots: [a]), allShots: store.shots, sims: sims.sessions, profileDriverCarry: drive)[0]
        let ballB = FiveBall.balls(FiveBall.Group(day: b.createdAt, club: b.setup.club, shots: [b]), allShots: store.shots, sims: sims.sessions, profileDriverCarry: drive)[0]
        let rows = ShotCompare.rows(
            ShotCompare.SideData(ball: ballA, tempo: TempoCorrection.effective(a, videos: store.shots)),
            ShotCompare.SideData(ball: ballB, tempo: TempoCorrection.effective(b, videos: store.shots))
        )
        return VStack(alignment: .leading, spacing: 8) {
            Text("數據對照").font(.headline)
            if rows.isEmpty {
                Text("這兩球還沒有可以對照的數據。").font(.footnote).foregroundStyle(.secondary)
            } else {
                Grid(alignment: .trailing, horizontalSpacing: 10, verticalSpacing: 6) {
                    GridRow {
                        Text("")
                        Text("A").font(.caption.weight(.bold)).foregroundStyle(Theme.brand)
                        Text("B").font(.caption.weight(.bold)).foregroundStyle(Theme.amber)
                        Text("B − A").font(.caption.weight(.bold))
                    }
                    ForEach(rows) { r in
                        GridRow {
                            Text(r.label).font(.footnote.weight(.semibold)).foregroundStyle(.secondary)
                                .gridColumnAlignment(.leading)
                            Text(r.a).font(.footnote.monospacedDigit()).lineLimit(1).minimumScaleFactor(0.8)
                            Text(r.b).font(.footnote.monospacedDigit()).lineLimit(1).minimumScaleFactor(0.8)
                            Text(r.diff ?? "").font(.footnote.monospacedDigit()).foregroundStyle(.secondary).lineLimit(1).minimumScaleFactor(0.8)
                        }
                    }
                }
                Text("桿頭速度沒有模擬器實測時是影片估計，只當參考。").font(.caption2).foregroundStyle(.secondary)
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 14).fill(Color(.secondarySystemGroupedBackground)))
    }
}
