import SwiftUI

/// 揮桿影片的桿頭速度與距離估計，以及「對應模擬器的這一球」校正入口
struct SpeedCard: View {
    let shot: ShotRecord
    let estimate: SpeedEstimator.Estimate?
    let sessions: [SimSession]
    let onLink: (SimLink?) -> Void

    @State private var editing = false
    @State private var manual = false

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("桿頭速度與距離估計").font(.headline)
            if let e = estimate {
                row("下桿手部最高速度", String(format: "約 %.1f 公尺／秒", e.handSpeed * BodyUnits.torsoMeters))
                if let club = e.clubSpeed, let ball = e.ballSpeed, let carry = e.carry {
                    HStack {
                        Text(e.calibratedModel ? "估計桿頭速度" : "桿頭速度（粗估）").foregroundStyle(.secondary)
                        Spacer()
                        Text("\(r(club.value)) mph").font(.headline.monospacedDigit())
                        Text("（\(r(club.lo))–\(r(club.hi))）").font(.caption).foregroundStyle(.secondary)
                    }
                    .font(.subheadline)
                    row("估計球速", "\(r(ball.lo))–\(r(ball.hi)) mph")
                    HStack {
                        Text("估計飛行距離 Carry").foregroundStyle(.secondary)
                        Spacer()
                        Text("\(r(carry.lo))–\(r(carry.hi)) 碼").font(.headline.monospacedDigit())
                    }
                    .font(.subheadline)
                }
                if let link = shot.simLink, let speed = link.clubSpeed {
                    row("模擬器實測", actualText(speed: speed, carry: link.carry))
                }
                if e.clubSpeed != nil {
                    Text(basisText(e))
                        .font(.caption2).foregroundStyle(.secondary)
                }
                if !e.calibratedModel {
                    VStack(alignment: .leading, spacing: 4) {
                        HStack {
                            Text("\(e.cameraAngle.label)機位校正進度").font(.caption)
                            Spacer()
                            Text("\(e.calibrated) / \(e.needed) 球").font(.caption.monospacedDigit())
                        }
                        ProgressView(value: Double(min(e.calibrated, e.needed)), total: Double(e.needed))
                        Text("在模擬器打球時同時錄影，輸入那一球的模擬器數據。累積 \(e.needed) 球同機位的配對後，估計會換成你自己的比例，準很多。")
                            .font(.caption2).foregroundStyle(.secondary)
                    }
                }
                if e.lowFrameRate {
                    Label("下桿只拍到很少畫格，手速誤差較大。建議用 iPhone 慢動作（120／240 fps）錄影。", systemImage: "exclamationmark.triangle")
                        .font(.footnote).foregroundStyle(Theme.amber)
                }
            } else {
                Text("這支影片量不到下桿手速（可能下桿太快、畫格太少，或身體沒有完整入鏡）。")
                    .font(.footnote).foregroundStyle(.secondary)
            }

            Divider()
            if let link = shot.simLink {
                SimLinkData(link: link)
                HStack {
                    Button("編輯數據") { manual = true }.buttonStyle(.bordered)
                    if !sessions.isEmpty { Button("改選場次") { editing = true }.buttonStyle(.bordered) }
                    Button("取消對應", role: .destructive) { onLink(nil) }.buttonStyle(.bordered)
                }
                .font(.subheadline)
            } else {
                if !sessions.isEmpty {
                    Button {
                        editing = true
                    } label: {
                        Label("從模擬器紀錄選這一球", systemImage: "link")
                            .frame(maxWidth: .infinity, minHeight: 44)
                    }
                    .buttonStyle(.bordered)
                }
                Button {
                    manual = true
                } label: {
                    Label("輸入這一球的模擬器數據", systemImage: "square.and.pencil")
                        .frame(maxWidth: .infinity, minHeight: 44)
                }
                .buttonStyle(.bordered)
                Text("補上模擬器數據後，會顯示在這裡、加入桿速校正，並一起給 AI 教練參考。")
                    .font(.caption2).foregroundStyle(.secondary)
            }
        }
        .padding()
        .background(Color(.secondarySystemBackground), in: RoundedRectangle(cornerRadius: 14))
        .sheet(isPresented: $editing) {
            SimLinkSheet(club: shot.setup.club, sessions: sessions, current: shot.simLink) { link in
                onLink(link)
                editing = false
            }
        }
        .sheet(isPresented: $manual) {
            SimShotEditor(shot: shot.simLink?.asShot ?? SimShot(), isNew: shot.simLink == nil) { saved in
                onLink(SimLink(values: saved.values, shotType: saved.shotType))
                manual = false
            }
        }
    }

    private func basisText(_ e: SpeedEstimator.Estimate) -> String {
        let basis = e.personalBasis == true
            ? "你這支桿 \(e.basisCount) 球模擬器數據"
            : "一般業餘球友的平均（這支桿的模擬器數據不到 3 球）"
        let source = e.calibratedModel
            ? "依你 \(e.calibrated) 球\(e.cameraAngle.label)機位的影片＋模擬器配對校正"
            : "還沒校正，先用一般球友的手速與桿速比例粗估，誤差約 ±20%"
        return "\(source)；距離換算用\(basis)。球速、距離還會受擊球點與發射條件影響，請當參考範圍。"
    }

    private func actualText(speed: Double, carry: Double?) -> String {
        var text = "\(num(speed)) mph"
        if let carry { text += "・\(num(carry)) 碼" }
        return text
    }

    private func r(_ v: Double) -> String { String(Int(v.rounded())) }

    private func num(_ v: Double) -> String {
        v == v.rounded() ? String(Int(v)) : String(format: "%.1f", v)
    }

    private func row(_ title: String, _ value: String) -> some View {
        HStack {
            Text(title).foregroundStyle(.secondary)
            Spacer()
            Text(value).monospacedDigit()
        }
        .font(.subheadline)
    }
}

/// 選模擬器場次的一球，或直接輸入數字
struct SimLinkSheet: View {
    let club: String
    let sessions: [SimSession]
    let current: SimLink?
    let onSave: (SimLink) -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var sessionID: UUID?

    var body: some View {
        NavigationStack {
            Form {
                Section("\(club) 的模擬器場次") {
                    Picker("場次", selection: $sessionID) {
                        ForEach(sessions) { s in
                            Text(sessionTitle(s)).tag(Optional(s.id))
                        }
                    }
                    if let session = sessions.first(where: { $0.id == sessionID }) {
                        ForEach(Array(session.activeShots.enumerated()), id: \.element.id) { index, s in
                            if let speed = s[.clubSpeed] {
                                Button {
                                    onSave(SimLink(shot: s, sessionID: session.id))
                                } label: {
                                    HStack {
                                        Text("第 \(index + 1) 球")
                                        Spacer()
                                        Text(shotText(speed: speed, carry: s[.carry])).monospacedDigit()
                                        if current?.simShotID == s.id { Image(systemName: "checkmark") }
                                    }
                                }
                            }
                        }
                    }
                }
            }
            .navigationTitle("對應模擬器")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("取消") { dismiss() } }
            }
            .onAppear { sessionID = current?.sessionID ?? sessions.first?.id }
        }
    }

    private func sessionTitle(_ s: SimSession) -> String {
        let date = s.createdAt.formatted(date: .abbreviated, time: .shortened)
        let device = s.device.isEmpty ? "" : " \(s.device)"
        return "\(date)\(device)（\(s.activeShots.count) 球）"
    }

    private func shotText(speed: Double, carry: Double?) -> String {
        var text = String(format: "%.1f mph", speed)
        if let carry { text += String(format: "・%.1f 碼", carry) }
        return text
    }
}

/// 已對應的模擬器數據：只列出有填的欄位
struct SimLinkData: View {
    let link: SimLink

    var body: some View {
        let full = link.asShot.derived
        VStack(alignment: .leading, spacing: 6) {
            Text("這一球的模擬器數據" + (link.shotType.map { "・\($0)" } ?? ""))
                .font(.subheadline.weight(.semibold))
            ForEach(SimField.allCases.filter { full[$0] != nil }) { f in
                HStack {
                    Text(f.label).foregroundStyle(.secondary)
                    Spacer()
                    Text(f.format(full[f])).monospacedDigit()
                }
                .font(.subheadline)
            }
        }
    }
}
