import SwiftUI

/// 換行排列的選項（膠囊按鈕）
struct FlowLayout: Layout {
    var spacing: CGFloat = 8

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let rows = arrange(width: proposal.width ?? .infinity, subviews: subviews)
        let height = rows.last.map { $0.y + $0.height } ?? 0
        let width = rows.map(\.width).max() ?? 0
        return CGSize(width: proposal.width ?? width, height: height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        for row in arrange(width: bounds.width, subviews: subviews) {
            for (index, x) in zip(row.indices, row.xs) {
                subviews[index].place(at: CGPoint(x: bounds.minX + x, y: bounds.minY + row.y), proposal: .unspecified)
            }
        }
    }

    private struct Row { var indices: [Int] = []; var xs: [CGFloat] = []; var y: CGFloat = 0; var height: CGFloat = 0; var width: CGFloat = 0 }

    private func arrange(width: CGFloat, subviews: Subviews) -> [Row] {
        var rows: [Row] = []
        var row = Row()
        var x: CGFloat = 0, y: CGFloat = 0
        for (i, view) in subviews.enumerated() {
            let size = view.sizeThatFits(.unspecified)
            if x > 0, x + size.width > width {
                rows.append(row)
                y += row.height + spacing
                row = Row(y: y)
                x = 0
            }
            row.indices.append(i)
            row.xs.append(x)
            row.height = max(row.height, size.height)
            x += size.width + spacing
            row.width = x - spacing
        }
        if !row.indices.isEmpty { rows.append(row) }
        return rows
    }
}

struct ChipButton: View {
    let label: String
    let selected: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Text(label)
                .font(.subheadline)
                .padding(.horizontal, 12).padding(.vertical, 7)
                .foregroundStyle(selected ? .white : .primary)
                .background(selected ? Theme.brand : Color(.secondarySystemBackground), in: Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}

/// 單選：再點一次取消
struct ChoiceChips: View {
    let title: String
    let options: [String]
    @Binding var value: String

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(title).font(.subheadline).foregroundStyle(.secondary)
            FlowLayout {
                ForEach(options, id: \.self) { o in
                    ChipButton(label: o, selected: value == o) { value = value == o ? "" : o }
                }
            }
        }
        .padding(.vertical, 4)
    }
}

/// 複選
struct MultiChips<T: Hashable>: View {
    let title: String
    let options: [(value: T, label: String)]
    @Binding var values: [T]

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(title).font(.subheadline).foregroundStyle(.secondary)
            FlowLayout {
                ForEach(options.indices, id: \.self) { i in
                    let o = options[i]
                    ChipButton(label: o.label, selected: values.contains(o.value)) {
                        if let i = values.firstIndex(of: o.value) { values.remove(at: i) } else { values.append(o.value) }
                    }
                }
            }
        }
        .padding(.vertical, 4)
    }
}

/// 球友檔案：1. 關於你　2. 我的球袋　3. App 從數據看到的你
struct ProfileView: View {
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var profileStore: ProfileStore
    @EnvironmentObject private var bag: BagStore
    @EnvironmentObject private var sims: SimStore
    @EnvironmentObject private var shots: ShotStore
    @State private var draft = PlayerProfile()
    @State private var showBag = false
    @State private var saved = false
    @State private var reanalyzed: Int?
    @State private var reanalyzeTotal = 0
    @State private var reanalyzeNote: String?

    private var insights: Insights {
        Insights.compute(sessions: sims.sessions, videos: shots.shots, profile: profileStore.profile)
    }

    var body: some View {
        NavigationStack {
            Form {
                AvatarSection()

                Section {
                    Picker("慣用手", selection: $draft.handedness) {
                        ForEach(Handedness.allCases) { Text($0.label).tag($0) }
                    }
                    ChoiceChips(title: "平均桿數", options: PlayerProfile.scoreOptions, value: $draft.scoreRange)
                    ChoiceChips(title: "球齡", options: PlayerProfile.yearsOptions, value: $draft.yearsPlaying)
                    MultiChips(title: "常見失誤（可複選）", options: PlayerProfile.Miss.allCases.map { (value: $0, label: $0.label) }, values: $draft.misses)
                    ChoiceChips(title: "一號木大概飛多遠（Carry）", options: PlayerProfile.carryOptions, value: $draft.driverCarry)
                    MultiChips(title: "練習目標（可複選）", options: PlayerProfile.goalOptions.map { (value: $0, label: $0) }, values: $draft.goals)
                    MultiChips(title: "身體需要注意的地方", options: PlayerProfile.limitationOptions.map { (value: $0, label: $0) }, values: $draft.limitations)
                    TextField("其他說明（選填）", text: $draft.limitationNote)
                    MultiChips(title: "常練習的地方", options: PlayerProfile.venueOptions.map { (value: $0, label: $0) }, values: $draft.venues)
                    ChoiceChips(title: "練習頻率", options: PlayerProfile.frequencyOptions, value: $draft.practicePerWeek)
                    Button(saved ? "已儲存" : "儲存球友檔案") {
                        draft.updatedAt = Date()
                        profileStore.profile = draft
                        saved = true
                    }
                    .fontWeight(.semibold)
                } header: {
                    Text("1. 關於你")
                } footer: {
                    Text("只問你自己才知道的事，約 1 分鐘。桿速、球路這些能量的，由 App 從數據算。")
                }

                Section {
                    Button { showBag = true } label: {
                        HStack {
                            Text("我的球袋").foregroundStyle(.primary)
                            Spacer()
                            Text(bag.clubs.isEmpty ? "還沒有球桿" : "\(bag.clubs.count) 支").foregroundStyle(.secondary)
                            Image(systemName: "chevron.right").font(.caption).foregroundStyle(.tertiary)
                        }
                    }
                    ForEach(bag.clubs) { c in
                        HStack {
                            Text(c.club)
                            Spacer()
                            Text(c.headName.isEmpty ? "未填型號" : c.headName).foregroundStyle(.secondary)
                        }
                        .font(.subheadline)
                    }
                } header: {
                    Text("2. 我的球袋")
                } footer: {
                    Text("記錄每支桿能怎麼調，球具建議只會提這支桿做得到的調整。")
                }

                insightsSection
            }
            .navigationTitle("球友檔案")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("完成") { dismiss() } }
            }
            .sheet(isPresented: $showBag) { BagView().environmentObject(bag) }
            .onAppear {
                draft = profileStore.profile ?? PlayerProfile(handedness: shots.setup.handedness)
            }
            .onChange(of: draft) { _, _ in saved = false }
        }
    }

    /// 用目前的分析方法重跑舊影片（保留 AI 教練的結果）
    private func reanalyze(_ list: [ShotRecord]) async {
        reanalyzeNote = nil
        reanalyzeTotal = list.count
        reanalyzed = 0
        var failed = 0
        for shot in list {
            do { try await shots.analyze(shot.id, keepCoach: true) } catch { failed += 1 }
            reanalyzed = (reanalyzed ?? 0) + 1
        }
        reanalyzed = nil
        reanalyzeNote = failed > 0 ? "完成，\(failed) 支找不到影片檔或分析失敗。" : "完成，平均已用新數據重算。"
    }

    @ViewBuilder
    private var insightsSection: some View {
        let ins = insights
        Section {
            if ins.totalShots == 0 && ins.tempo.isEmpty {
                Text("還沒有數據。打模擬器、拍揮桿影片後，這裡會自動整理你的桿速、擊球效率、Carry、主要球路與節奏。")
                    .font(.subheadline).foregroundStyle(.secondary)
            }
            ForEach(ins.clubs) { c in
                VStack(alignment: .leading, spacing: 4) {
                    HStack {
                        Text(c.club).font(.headline)
                        Spacer()
                        Text("\(c.sessions) 場・\(c.shots) 球").font(.caption).foregroundStyle(.secondary)
                    }
                    Text([
                        c.clubSpeed.map { String(format: "桿速 %.0f mph", $0) },
                        c.smash.map { String(format: "Smash %.2f", $0) + (c.smashSD.map { String(format: "±%.2f", $0) } ?? "") },
                        c.carry.map { String(format: "Carry %.0f 碼", $0) },
                        c.launchHSD.map { String(format: "出球方向 ±%.1f°", $0) },
                        c.dominantFlight.map { "最常見 \($0.name)（\(Int(($0.share * 100).rounded()))%）" },
                    ].compactMap { $0 }.joined(separator: "・"))
                    .font(.subheadline)
                }
            }
            ForEach(ins.tempo, id: \.summary) { t in
                Text(String(format: "揮桿節奏（歷史影片平均）：%@，上桿 %.2f 秒／下桿 %.2f 秒，%.2f : 1", t.summary, t.backswing, t.downswing, t.ratio))
                    .font(.subheadline)
            }
            if !ins.tempo.isEmpty {
                Text("有自填設備數據的影片用設備值；只算目前分析方法的結果，疑似慢動作沒換算好的影片不列入。")
                    .font(.footnote).foregroundStyle(.secondary)
            }
            let stale = TempoCorrection.staleShots(shots.shots)
            if !stale.isEmpty || reanalyzeNote != nil {
                VStack(alignment: .leading, spacing: 6) {
                    if !stale.isEmpty {
                        Text("有 \(stale.count) 支影片是用舊方法分析的，節奏秒數不準，沒有算進平均。")
                            .font(.footnote)
                        if let done = reanalyzed {
                            ProgressView(value: Double(done), total: Double(max(reanalyzeTotal, 1))) {
                                Text("重新分析中…（\(done) / \(reanalyzeTotal)）").font(.footnote)
                            }
                        } else {
                            Button("用新方法重新分析") { Task { await reanalyze(stale) } }
                                .font(.footnote.weight(.semibold))
                        }
                    }
                    if let note = reanalyzeNote {
                        Text(note).font(.footnote).foregroundStyle(.secondary)
                    }
                }
            }
            if !ins.comparisons.isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    Text("你的感覺 vs. 數據").font(.headline)
                    ForEach(ins.comparisons, id: \.self) { Label($0, systemImage: "arrow.left.arrow.right").font(.subheadline) }
                }
            } else if profileStore.profile?.isFilled == true && ins.totalShots > 0 && ins.totalShots < Insights.minShotsForComparison {
                Text("累積 \(Insights.minShotsForComparison) 球以上，就會比對你的自述和數據。").font(.footnote).foregroundStyle(.secondary)
            }
        } header: {
            Text("3. App 從數據看到的你")
        }
    }
}
