import AVFoundation
import SwiftUI

enum TracerMode {
    case ball, land
}

/// 疊在影片上的球路線：跟著播放時間從擊球點畫出去；編輯時可以點球、拖落點
struct TracerOverlay: View {
    let player: AVPlayer
    let shot: ShotRecord
    let tracer: BallTracer
    /// 影片轉正後的寬高
    let videoSize: CGSize?
    let mode: TracerMode?
    /// 拖拉中（只改畫面）
    var onDraft: (BallTracer) -> Void
    /// 放開手指（存檔）
    var onCommit: (BallTracer) -> Void

    @State private var dragging: BallTracer?

    private static let red = Color(red: 1, green: 0.23, blue: 0.18)

    var body: some View {
        GeometryReader { geo in
            let rect = TracerMath.contentRect(box: geo.size, video: videoSize ?? geo.size)
            let points = TracerMath.points(tracer, shot: shot)
            TimelineView(.animation(paused: mode != nil)) { _ in
                let progress = mode != nil ? 1 : TracerMath.progress(videoTime: player.currentTime().seconds, shot: shot)
                let shown = TracerMath.partial(points, progress: progress)
                ZStack {
                    if shown.count > 1 {
                        path(shown, in: rect)
                            .stroke(.white.opacity(0.55), style: StrokeStyle(lineWidth: 8, lineCap: .round, lineJoin: .round))
                        path(shown, in: rect)
                            .stroke(Self.red, style: StrokeStyle(lineWidth: 3.5, lineCap: .round, lineJoin: .round))
                    }
                    if mode != nil || progress > 0 {
                        let r: CGFloat = mode == .ball ? 9 : 4
                        Circle().fill(.white).overlay(Circle().stroke(Self.red, lineWidth: 2.5))
                            .frame(width: r * 2, height: r * 2)
                            .position(screen(tracer.ball, in: rect))
                    }
                    if mode == .land {
                        Circle().fill(Self.red.opacity(0.25)).overlay(Circle().stroke(Self.red, lineWidth: 3))
                            .frame(width: 28, height: 28)
                            .position(screen(TracerMath.landing(tracer, shot: shot), in: rect))
                    }
                    if mode != nil {
                        Rectangle().strokeBorder(.white.opacity(0.6), style: StrokeStyle(lineWidth: 2, dash: [6, 4]))
                            .frame(width: rect.width, height: rect.height)
                            .position(x: rect.midX, y: rect.midY)
                    }
                }
            }
            .contentShape(Rectangle())
            .gesture(DragGesture(minimumDistance: 0)
                .onChanged { value in
                    guard let mode else { return }
                    let p = TracerPoint(x: min(1, max(0, (value.location.x - rect.minX) / rect.width)),
                                        y: min(1, max(0, (value.location.y - rect.minY) / rect.height)))
                    var next = dragging ?? tracer
                    if mode == .ball { next.ball = p } else { next.land = p }
                    dragging = next
                    onDraft(next)
                }
                .onEnded { _ in
                    if let dragging { onCommit(dragging) }
                    dragging = nil
                })
        }
        .allowsHitTesting(mode != nil)
        .accessibilityHidden(mode == nil)
        .accessibilityLabel(mode == .ball ? "點一下球的位置" : "拖拉球的落點")
    }

    private func screen(_ p: TracerPoint, in rect: CGRect) -> CGPoint {
        CGPoint(x: rect.minX + p.x * rect.width, y: rect.minY + p.y * rect.height)
    }

    private func path(_ pts: [TracerPoint], in rect: CGRect) -> Path {
        Path { path in
            path.addLines(pts.map { screen($0, in: rect) })
        }
    }
}

/// 球路設定：球的位置、球路形狀、高度、落點
struct TracerCard: View {
    let shot: ShotRecord
    let tracer: BallTracer?
    let mode: TracerMode?
    var onMode: (TracerMode?) -> Void
    var onSave: (BallTracer?) -> Void
    /// 影片檔，自動找球用
    var videoURL: URL?

    @State private var finding = false
    @State private var found: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Label("球路線", systemImage: "scribble.variable").font(.headline)
            if let found {
                Text(found).font(.footnote).foregroundStyle(.secondary)
            }
            if let tracer {
                editor(tracer)
            } else {
                Text("自動從影片找出球的位置，從擊球那一刻開始畫出球飛出去的線。")
                    .font(.footnote).foregroundStyle(.secondary)
                Button {
                    autoBall(TracerMath.defaultTracer(for: shot))
                } label: {
                    Label(finding ? "找球中…" : "加上球路線", systemImage: "plus").frame(maxWidth: .infinity, minHeight: 44)
                }
                .buttonStyle(.bordered)
                .disabled(finding)
            }
        }
        .onChange(of: shot.id) { found = nil }
        .padding()
        .background(Color(.secondarySystemBackground), in: RoundedRectangle(cornerRadius: 14))
    }

    /// 從影片自動找球；找不到就請球友在影片上點
    private func autoBall(_ base: BallTracer) {
        onMode(nil)
        finding = true
        found = nil
        Task {
            var point: TracerPoint?
            if let videoURL { point = await BallFinder.locate(shot: shot, videoURL: videoURL) }
            finding = false
            if let point {
                var t = base
                t.ball = point
                onSave(t)
                found = "已從影片自動找到球的位置。位置不對可以按「移動球的位置」調整。"
            } else {
                onSave(base)
                onMode(.ball)
                found = shot.metrics?.phases.impact == nil
                    ? "還沒分析出擊球時間，沒辦法自動找球，請在影片上點一下球的位置。"
                    : "影片裡沒找到球（可能被桿頭或腳擋住、或球太小），請在影片上點一下球的位置。"
            }
        }
    }

    @ViewBuilder
    private func editor(_ tracer: BallTracer) -> some View {
        let sim = TracerMath.simHasFlight(shot.simLink)
        let faceOn = shot.setup.cameraAngle == .faceOn
        if mode == .ball {
            Text("在影片上點一下球的位置（擊球前那一格最準），可以拖著微調。")
                .font(.footnote).foregroundStyle(Theme.amber)
        } else if mode == .land {
            Text("在影片上拖拉紅圈，放到球落下的位置。")
                .font(.footnote).foregroundStyle(Theme.amber)
        }
        if sim {
            Toggle("依模擬器數據畫（出球方向、旋轉軸、最高點）", isOn: Binding(
                get: { tracer.useSim == true },
                set: { var t = tracer; t.useSim = $0 ? true : nil; onSave(t) }
            ))
            .font(.subheadline)
        }
        if !(sim && tracer.useSim == true) {
            if !faceOn {
                Picker("球路", selection: Binding(
                    get: { tracer.curve },
                    set: { var t = tracer; t.curve = $0; t.land = nil; onSave(t) }
                )) {
                    ForEach(BallTracer.Curve.allCases) { Text($0.label).tag($0) }
                }
                .pickerStyle(.segmented)
            }
            Picker("高度", selection: Binding(
                get: { tracer.height },
                set: { var t = tracer; t.height = $0; onSave(t) }
            )) {
                ForEach(BallTracer.Height.allCases) { Text("高度\($0.label)").tag($0) }
            }
            .pickerStyle(.segmented)
        }
        if faceOn {
            Text("正面拍攝看不出左右曲，只畫高度；要看左右曲請從後方沿目標線拍。")
                .font(.caption).foregroundStyle(.secondary)
        }
        if shot.metrics?.phases.impact == nil {
            Text("還沒分析出擊球時間，先整條顯示；分析後會從擊球那一刻開始畫。")
                .font(.caption).foregroundStyle(.secondary)
        }
        HStack {
            modeButton(mode == .ball ? "完成" : "移動球的位置", on: mode == .ball) { onMode(mode == .ball ? nil : .ball) }
            modeButton(mode == .land ? "完成" : "拖拉落點", on: mode == .land) { onMode(mode == .land ? nil : .land) }
        }
        if videoURL != nil {
            Button {
                var t = tracer
                t.land = nil
                autoBall(t)
            } label: {
                Text(finding ? "找球中…" : "自動找球").frame(maxWidth: .infinity, minHeight: 36)
            }
            .buttonStyle(.bordered)
            .disabled(finding)
        }
        HStack {
            if tracer.land != nil {
                Button("落點自動") { var t = tracer; t.land = nil; onSave(t) }
                    .buttonStyle(.bordered)
            }
            Button("移除球路線", role: .destructive) {
                onMode(nil)
                onSave(nil)
            }
            .buttonStyle(.bordered)
        }
    }

    @ViewBuilder
    private func modeButton(_ title: String, on: Bool, action: @escaping () -> Void) -> some View {
        if on {
            Button(action: action) { Text(title).frame(maxWidth: .infinity, minHeight: 36) }
                .buttonStyle(.borderedProminent)
        } else {
            Button(action: action) { Text(title).frame(maxWidth: .infinity, minHeight: 36) }
                .buttonStyle(.bordered)
        }
    }
}
