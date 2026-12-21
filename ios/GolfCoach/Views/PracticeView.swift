import SwiftUI

/// 五球練習：從同一天、同一支桿的影片挑最多五球細看，整組數字另外統計
struct PracticeView: View {
    let day: Date
    let club: String

    @EnvironmentObject private var store: ShotStore
    @EnvironmentObject private var sims: SimStore
    @EnvironmentObject private var profileStore: ProfileStore

    @State private var mode: FiveBall.Mode = .recommend
    @State private var picks: [FiveBall.Pick] = []
    @State private var loaded = false
    /// 正在替換哪一球
    @State private var replacing: UUID?
    /// 兩球並排選的 A、B
    @State private var compareA: UUID?
    @State private var compareB: UUID?

    private var balls: [FiveBall.Ball] {
        let group = FiveBall.group(store.shots, day: day, club: club)
        return FiveBall.balls(group, allShots: store.shots, sims: sims.sessions, profileDriverCarry: profileStore.profile?.driverCarry)
    }

    var body: some View {
        let all = balls
        let usable = all.filter(\.usable)
        List {
            if usable.isEmpty {
                Section {
                    Text("這組有 \(all.count) 支影片，但都還沒有揮桿分析或模擬器數據。先打開影片完成分析，再回來挑球。")
                        .font(.subheadline)
                }
            } else {
                Section {
                    Picker("挑球方式", selection: Binding(get: { mode }, set: { choose($0, all) })) {
                        ForEach(FiveBall.Mode.allCases) { m in Text(m.label).tag(m) }
                    }
                    .pickerStyle(.segmented)
                    Text(FiveBall.sampleNote(mode, picks, usableCount: usable.count))
                        .font(.footnote).foregroundStyle(Theme.brand)
                }

                pickedSection(all, usable: usable)

                compareSection(all)

                if mode == .manual {
                    Section("勾選要細看的球（最多 \(FiveBall.maxPick) 球）") {
                        ForEach(usable, id: \.id) { b in
                            manualRow(b)
                        }
                    }
                }

                Section {
                    ForEach(FiveBall.stats(all), id: \.self) { line in
                        Text(line).font(.subheadline)
                    }
                } header: {
                    Text("整組統計")
                } footer: {
                    Text("用這組全部可分析的球計算，不只上面細看的球。")
                }

                Section {
                    Button("重新開始（回到系統推薦）") { restart(all) }
                }
            }

            ClubTasksSection(club: club, day: day)
        }
        .navigationTitle("五球練習・\(ClubNames.display(club))")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .principal) {
                VStack(spacing: 0) {
                    Text("五球練習・\(ClubNames.display(club))").font(.headline)
                    Text(DailyReport.label(day)).font(.caption2).foregroundStyle(.secondary)
                }
            }
        }
        .onAppear { load(all) }
        .onChange(of: store.shots) { _, _ in
            // 資料變動（例如刪了一球）時把失效的球拿掉
            picks = FiveBall.valid(picks, balls)
        }
    }

    // MARK: 已選的球

    private struct PickedRow: Identifiable {
        var number: Int
        var pick: FiveBall.Pick
        var ball: FiveBall.Ball
        var id: UUID { pick.id }
    }

    private func pickedSection(_ all: [FiveBall.Ball], usable: [FiveBall.Ball]) -> some View {
        var byID: [UUID: FiveBall.Ball] = [:]
        for b in all { byID[b.id] = b }
        var rows: [PickedRow] = []
        for p in picks { if let b = byID[p.id] { rows.append(PickedRow(number: 0, pick: p, ball: b)) } }
        // 依打球時間排，回看時比較順
        rows.sort { $0.ball.shot.createdAt < $1.ball.shot.createdAt }
        for i in rows.indices { rows[i].number = i + 1 }
        var others: [FiveBall.Ball] = []
        for b in usable where !picks.contains(where: { $0.id == b.id }) { others.append(b) }
        let total = min(FiveBall.maxPick, usable.count)

        return Group {
            Section {
                HStack {
                    Text("細看的球（\(rows.count)／\(total)）").font(.headline)
                    Spacer()
                    if mode == .random {
                        Button("重抽") { commit(.random, FiveBall.randomPick(all)) }
                            .font(.subheadline.weight(.semibold))
                            .buttonStyle(.borderless)
                    }
                }
                if rows.isEmpty {
                    Text(mode == .manual ? "還沒有選球。從下方清單勾選最多五球。" : "還沒有選球。")
                        .foregroundStyle(.secondary)
                }
            }
            ForEach(rows) { row in
                Section {
                    pickRow(number: row.number, pick: row.pick, ball: row.ball, others: others)
                    // 預覽放在自己的一列：清單裡的 NavigationLink 會讓整列都變成連結
                    NavigationLink(value: row.ball.id) {
                        Text("預覽這一球").font(.subheadline)
                    }
                }
            }
        }
    }

    /// 從細看的球中挑兩球並排比較
    @ViewBuilder
    private func compareSection(_ all: [FiveBall.Ball]) -> some View {
        let ids: [UUID] = pickedIDsByTime(all)
        if ids.count >= 2 {
            let a: UUID = compareA.flatMap { ids.contains($0) ? $0 : nil } ?? ids[0]
            let bCandidate: UUID? = compareB.flatMap { ids.contains($0) && $0 != a ? $0 : nil }
            let b: UUID = bCandidate ?? ids.first(where: { $0 != a }) ?? ids[1]
            Section {
                Picker("A", selection: Binding(get: { a }, set: { compareA = $0 })) {
                    ForEach(ids, id: \.self) { id in
                        Text(compareLabel(id, ids, all)).tag(id)
                    }
                }
                Picker("B", selection: Binding(get: { b }, set: { compareB = $0 })) {
                    ForEach(ids.filter { $0 != a }, id: \.self) { id in
                        Text(compareLabel(id, ids, all)).tag(id)
                    }
                }
                NavigationLink(value: CompareRoute(a: a, b: b)) {
                    Label("並排比較", systemImage: "rectangle.split.2x1").font(.subheadline.weight(.semibold))
                }
            } header: {
                Text("兩球並排")
            } footer: {
                Text("挑兩球對齊同一個動作，一起慢放或逐格看。")
            }
        }
    }

    /// 細看的球，依打球時間排
    private func pickedIDsByTime(_ all: [FiveBall.Ball]) -> [UUID] {
        var list: [FiveBall.Ball] = []
        for b in all where picks.contains(where: { $0.id == b.id }) { list.append(b) }
        list.sort { $0.shot.createdAt < $1.shot.createdAt }
        return list.map(\.id)
    }

    private func compareLabel(_ id: UUID, _ ids: [UUID], _ all: [FiveBall.Ball]) -> String {
        let n = (ids.firstIndex(of: id) ?? 0) + 1
        let time = all.first { $0.id == id }?.shot.createdAt.formatted(date: .omitted, time: .shortened) ?? ""
        return "\(n)．\(time)"
    }

    private func pickRow(number: Int, pick: FiveBall.Pick, ball: FiveBall.Ball, others: [FiveBall.Ball]) -> some View {
        var sources: [String] = []
        for r in pick.reasons where !sources.contains(r.source) { sources.append(r.source) }
        return VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 10) {
                Text("\(number)")
                    .font(.footnote.weight(.bold)).foregroundStyle(.white)
                    .frame(width: 26, height: 26)
                    .background(Circle().fill(Theme.brand))
                Text(ball.shot.createdAt.formatted(date: .abbreviated, time: .shortened)).font(.subheadline.weight(.semibold))
                Spacer()
                if mode == .manual {
                    Button("移除") { commit(.manual, FiveBall.toggle(picks, pick.id)) }
                        .font(.footnote.weight(.semibold)).buttonStyle(.borderless)
                } else {
                    Button(replacing == pick.id ? "取消" : "替換") { replacing = replacing == pick.id ? nil : pick.id }
                        .font(.footnote.weight(.semibold)).buttonStyle(.borderless)
                        .disabled(others.isEmpty)
                }
            }
            FlowLayout(spacing: 4) {
                ForEach(pick.reasons, id: \.self) { r in
                    chip(r.text, strong: true)
                }
                ForEach(sources, id: \.self) { s in
                    chip(s, strong: false)
                }
            }
            numbersView(ball)
            if replacing == pick.id {
                Divider()
                Text("換成哪一球？").font(.caption).foregroundStyle(.secondary)
                ForEach(others, id: \.id) { b in
                    Button {
                        commit(mode, FiveBall.replace(picks, pick.id, with: b.id))
                        replacing = nil
                    } label: {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(b.shot.createdAt.formatted(date: .omitted, time: .shortened)).font(.subheadline.weight(.semibold))
                            numbersView(b)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(10)
                        .background(RoundedRectangle(cornerRadius: 10).stroke(Color.secondary.opacity(0.3)))
                    }
                    .buttonStyle(.plain)
                }
            }
        }
        .padding(.vertical, 4)
    }

    private func manualRow(_ b: FiveBall.Ball) -> some View {
        let on = picks.contains { $0.id == b.id }
        let full = !on && picks.count >= FiveBall.maxPick
        return Button {
            commit(.manual, FiveBall.toggle(picks, b.id))
        } label: {
            HStack(spacing: 12) {
                Image(systemName: on ? "checkmark.square.fill" : "square")
                    .font(.title3)
                    .foregroundStyle(on ? Theme.brand : Color.secondary)
                VStack(alignment: .leading, spacing: 2) {
                    Text(b.shot.createdAt.formatted(date: .omitted, time: .shortened)).font(.subheadline.weight(.semibold))
                    numbersView(b)
                }
                Spacer()
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(full)
        .opacity(full ? 0.5 : 1)
    }

    private func numbersView(_ b: FiveBall.Ball) -> some View {
        FlowLayout(spacing: 10) {
            ForEach(FiveBall.numbers(b), id: \.self) { t in
                Text(t).font(.caption.monospacedDigit()).foregroundStyle(.secondary).fixedSize()
            }
        }
    }

    private func chip(_ text: String, strong: Bool) -> some View {
        Text(text)
            .font(.caption)
            .padding(.horizontal, 8).padding(.vertical, 2)
            .foregroundStyle(strong ? Theme.brand : Color.primary)
            .background(Capsule().fill(strong ? Theme.brandBackground : Color(white: 0.93)))
    }

    // MARK: 狀態

    private func load(_ all: [FiveBall.Ball]) {
        guard !loaded else { return }
        loaded = true
        if let saved = FiveBall.load(day: day, club: club) {
            let kept = FiveBall.valid(saved.picks, all)
            if !kept.isEmpty || saved.mode == .manual {
                mode = saved.mode
                picks = kept
                return
            }
        }
        mode = .recommend
        picks = FiveBall.recommend(all)
    }

    private func commit(_ m: FiveBall.Mode, _ p: [FiveBall.Pick]) {
        mode = m
        picks = p
        FiveBall.save(FiveBall.Saved(mode: m, picks: p), day: day, club: club)
    }

    private func choose(_ m: FiveBall.Mode, _ all: [FiveBall.Ball]) {
        guard m != mode else { return }
        replacing = nil
        switch m {
        case .recommend: commit(m, FiveBall.recommend(all))
        case .random: commit(m, FiveBall.randomPick(all))
        case .manual:
            var mine: [FiveBall.Pick] = []
            for p in picks { mine.append(FiveBall.Pick(id: p.id, reasons: [FiveBall.Reason(text: "你選的球", source: "自己挑選")])) }
            commit(m, mine)
        }
    }

    private func restart(_ all: [FiveBall.Ball]) {
        replacing = nil
        FiveBall.save(nil, day: day, club: club)
        mode = .recommend
        picks = FiveBall.recommend(all)
    }
}
