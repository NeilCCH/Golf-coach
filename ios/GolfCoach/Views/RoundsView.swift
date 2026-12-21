import SwiftUI
import UIKit

struct RoundsRoute: Hashable {}

/// 記分列表與開新的一場
struct RoundsView: View {
    @EnvironmentObject private var rounds: RoundStore
    @State private var course = ""
    @State private var holes = 18
    @State private var startHole = 1
    @State private var opened: UUID?

    var body: some View {
        let courses = Scoring.knownCourses(rounds.rounds)
        List {
            Section {
                TextField("球場名稱，例如：林口球場", text: $course)
                if !courses.isEmpty {
                    Menu {
                        ForEach(courses, id: \.self) { c in
                            Button(c) { course = c }
                        }
                    } label: {
                        Label("選去過的球場", systemImage: "clock.arrow.circlepath")
                    }
                }
                Picker("洞數", selection: $holes) {
                    Text("18 洞").tag(18)
                    Text("9 洞").tag(9)
                }
                .pickerStyle(.segmented)
                if holes == 9 {
                    Picker("從哪一洞開始", selection: $startHole) {
                        Text("前九（1～9）").tag(1)
                        Text("後九（10～18）").tag(10)
                    }
                    .pickerStyle(.segmented)
                }
                Button {
                    begin()
                } label: {
                    Text("開始記分").frame(maxWidth: .infinity).font(.headline)
                }
                .buttonStyle(.borderedProminent)
            } header: {
                Text("開始新的一場")
            } footer: {
                Text("存在手機裡，球場沒有網路也能記。去過的球場會帶入上次的各洞標準桿；新球場先用一般 72 桿配置，記分時可以每洞修改。")
            }

            let summary = bestAndAverage()
            if !summary.isEmpty {
                Section("我的成績") {
                    ForEach(summary, id: \.self) { line in Text(line) }
                }
            }

            if !rounds.rounds.isEmpty {
                Section("紀錄") {
                    ForEach(rounds.rounds) { r in
                        Button { opened = r.id } label: { RoundRow(round: r) }
                            .buttonStyle(.plain)
                    }
                }
            }
        }
        .navigationTitle("下場記分")
        .onAppear {
            if course.isEmpty, let first = courses.first { course = first }
        }
        .navigationDestination(item: $opened) { id in
            RoundView(roundID: id)
        }
    }

    private func begin() {
        let r = Scoring.newRound(course: course, holes: holes, startHole: startHole, rounds: rounds.rounds)
        if rounds.save(r) { opened = r.id }
    }

    private func bestAndAverage() -> [String] {
        var totals: [Int] = []
        for r in rounds.rounds where r.holes == 18 {
            let s = Scoring.stats(r)
            if s.played == 18 { totals.append(s.strokes) }
        }
        guard let best = totals.min() else { return [] }
        let recent = Array(totals.prefix(5))
        let avg = Double(recent.reduce(0, +)) / Double(recent.count)
        return ["18 洞最佳 \(best) 桿", "最近 \(recent.count) 場平均 \(String(format: "%.1f", avg)) 桿"]
    }
}

private struct RoundRow: View {
    let round: Round

    var body: some View {
        let s = Scoring.stats(round)
        HStack {
            VStack(alignment: .leading, spacing: 2) {
                Text(round.course.isEmpty ? "未命名球場" : round.course).font(.headline)
                Text(subtitle(s)).font(.caption).foregroundStyle(.secondary)
            }
            Spacer()
            if s.played > 0 {
                VStack(alignment: .trailing, spacing: 0) {
                    Text("\(s.strokes)").font(.title2.weight(.bold).monospacedDigit()).foregroundStyle(Theme.brand)
                    Text(Scoring.toParText(s.toPar)).font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                }
            }
        }
        .contentShape(Rectangle())
    }

    private func subtitle(_ s: Scoring.Stats) -> String {
        var text = "\(DailyReport.label(DailyReport.startOfDay(round.createdAt)))・\(round.holes) 洞"
        if round.holes == 9 { text += round.startHole == 1 ? "（前九）" : "（後九）" }
        if round.finishedAt == nil && s.played < round.holes { text += "・打到第 \(s.played) 洞" }
        return text
    }
}

/// 數字加減；還沒填時，第一次按「＋」帶入預設值，「−」帶入預設值減一
private struct ScoreStepper: View {
    let label: String
    let value: Int?
    let start: Int
    let range: ClosedRange<Int>
    var big = false
    let onSet: (Int?) -> Void

    var body: some View {
        VStack(spacing: 4) {
            Text(label).font(.caption).foregroundStyle(.secondary)
            HStack(spacing: big ? 18 : 10) {
                circleButton("minus", enabled: value.map { $0 > range.lowerBound } ?? true) { step(-1) }
                    .accessibilityLabel("\(label)減一")
                Text(value.map { "\($0)" } ?? "—")
                    .font(.system(size: big ? 52 : 28, weight: .bold).monospacedDigit())
                    .frame(minWidth: big ? 72 : 36)
                circleButton("plus", enabled: value.map { $0 < range.upperBound } ?? true) { step(1) }
                    .accessibilityLabel("\(label)加一")
            }
            if value != nil {
                Button("清除") { onSet(nil) }.font(.caption).buttonStyle(.borderless)
            } else {
                Text(" ").font(.caption)
            }
        }
    }

    private func circleButton(_ icon: String, enabled: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: icon)
                .font(.system(size: big ? 26 : 18, weight: .semibold))
                .frame(width: big ? 64 : 44, height: big ? 64 : 44)
                .background(Circle().stroke(Color(.separator)))
        }
        .buttonStyle(.borderless)
        .disabled(!enabled)
    }

    private func step(_ d: Int) {
        let next: Int
        if let v = value { next = v + d } else { next = d > 0 ? start : start - 1 }
        onSet(min(range.upperBound, max(range.lowerBound, next)))
    }
}

/// 一場的記分頁
struct RoundView: View {
    let roundID: UUID

    @EnvironmentObject private var rounds: RoundStore
    @Environment(\.dismiss) private var dismiss
    @AppStorage("keepAwakeWhileScoring") private var keepAwake = true
    @State private var index = 0
    @State private var mode = 0
    @State private var prepared = false
    @State private var confirmDelete = false
    @State private var copied = false
    @State private var note = ""

    var body: some View {
        Group {
            if let round = rounds.round(id: roundID) {
                content(round)
            } else {
                Text("找不到這場紀錄。").foregroundStyle(.secondary)
            }
        }
        .onAppear {
            guard !prepared, let round = rounds.round(id: roundID) else { return }
            prepared = true
            let open = round.scores.firstIndex { $0.strokes == nil }
            if round.finishedAt != nil || open == nil { mode = 1 } else { index = open ?? 0 }
            note = round.note
            updateIdleTimer(round)
        }
        .onDisappear { UIApplication.shared.isIdleTimerDisabled = false }
        .onChange(of: keepAwake) { _, _ in
            if let round = rounds.round(id: roundID) { updateIdleTimer(round) }
        }
    }

    private func updateIdleTimer(_ round: Round) {
        UIApplication.shared.isIdleTimerDisabled = keepAwake && round.finishedAt == nil
    }

    @ViewBuilder
    private func content(_ round: Round) -> some View {
        let s = Scoring.stats(round)
        List {
            Section {
                Picker("檢視", selection: $mode) {
                    Text("逐洞記分").tag(0)
                    Text("記分卡與總結").tag(1)
                }
                .pickerStyle(.segmented)
            }
            if mode == 0 {
                holeSections(round)
            } else {
                summarySections(round, s)
            }
        }
        .navigationTitle(round.course.isEmpty ? "未命名球場" : round.course)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                VStack(spacing: 0) {
                    Text(s.played > 0 ? "\(s.strokes)" : "—").font(.headline.monospacedDigit()).foregroundStyle(Theme.brand)
                    if s.played > 0 { Text(Scoring.toParText(s.toPar)).font(.caption2).foregroundStyle(.secondary) }
                }
                .accessibilityLabel("目前成績")
            }
        }
    }

    // MARK: 逐洞

    @ViewBuilder
    private func holeSections(_ round: Round) -> some View {
        let i = min(index, round.scores.count - 1)
        let hole = round.scores[i]
        Section {
            ScrollViewReader { proxy in
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 6) {
                        ForEach(0..<round.scores.count, id: \.self) { k in
                            holeChip(round, k, current: k == i).id(k)
                        }
                    }
                    .padding(.vertical, 4)
                }
                .onAppear { proxy.scrollTo(i, anchor: .center) }
                .onChange(of: index) { _, v in withAnimation { proxy.scrollTo(v, anchor: .center) } }
            }
        }

        Section {
            VStack(spacing: 16) {
                HStack {
                    Text("第 \(round.holeNumber(i)) 洞").font(.title2.weight(.bold))
                    Spacer()
                    Picker("標準桿", selection: Binding(get: { hole.par }, set: { v in update(round, i) { $0.par = v } })) {
                        Text("Par 3").tag(3)
                        Text("Par 4").tag(4)
                        Text("Par 5").tag(5)
                    }
                    .pickerStyle(.segmented)
                    .frame(maxWidth: 200)
                }
                ScoreStepper(label: "桿數", value: hole.strokes, start: hole.par, range: 1...15, big: true) { v in
                    update(round, i) { $0.strokes = v }
                }
                if hole.strokes != nil {
                    Text((Scoring.scoreName(hole) ?? "") + (Scoring.isGir(hole) == true ? "・標準桿上果嶺" : ""))
                        .font(.subheadline.weight(.semibold)).foregroundStyle(Theme.brand)
                }
                HStack(alignment: .top) {
                    ScoreStepper(label: "推桿", value: hole.putts, start: 2, range: 0...6) { v in
                        update(round, i) { $0.putts = v }
                    }
                    .frame(maxWidth: .infinity)
                    ScoreStepper(label: "罰桿", value: hole.penalties, start: 1, range: 0...6) { v in
                        update(round, i) { $0.penalties = (v == 0 ? nil : v) }
                    }
                    .frame(maxWidth: .infinity)
                }
                if hole.par >= 4 {
                    VStack(spacing: 6) {
                        Text("開球落點").font(.caption).foregroundStyle(.secondary)
                        HStack(spacing: 8) {
                            ForEach(Fairway.allCases) { f in
                                fairwayButton(round, i, f, on: hole.fairway == f)
                            }
                        }
                    }
                }
            }
            .padding(.vertical, 8)
        }

        Section {
            HStack(spacing: 10) {
                Button { index = max(0, i - 1) } label: { Text("‹ 上一洞").frame(maxWidth: .infinity) }
                    .buttonStyle(.bordered)
                    .disabled(i == 0)
                if i < round.scores.count - 1 {
                    Button { index = i + 1 } label: { Text("下一洞 ›").frame(maxWidth: .infinity) }
                        .buttonStyle(.borderedProminent)
                } else {
                    Button { mode = 1 } label: { Text("看總結").frame(maxWidth: .infinity) }
                        .buttonStyle(.borderedProminent)
                }
            }
            .listRowBackground(Color.clear)
            Toggle("記分時螢幕保持亮著", isOn: $keepAwake)
        }
    }

    private func holeChip(_ round: Round, _ k: Int, current: Bool) -> some View {
        let h = round.scores[k]
        return Button { index = k } label: {
            VStack(spacing: 2) {
                Text("\(round.holeNumber(k))").font(.caption2).foregroundStyle(.secondary)
                Text(h.strokes.map { "\($0)" } ?? "·").font(.headline.monospacedDigit())
            }
            .frame(width: 40, height: 48)
            .background(RoundedRectangle(cornerRadius: 10).fill(h.strokes != nil ? Theme.brandBackground : Color(.systemBackground)))
            .overlay(RoundedRectangle(cornerRadius: 10).stroke(current ? Theme.brand : Color(.separator), lineWidth: current ? 2 : 1))
        }
        .buttonStyle(.plain)
        .accessibilityLabel("第 \(round.holeNumber(k)) 洞")
    }

    private func fairwayButton(_ round: Round, _ i: Int, _ f: Fairway, on: Bool) -> some View {
        Button {
            update(round, i) { $0.fairway = on ? nil : f }
        } label: {
            Text(f.label)
                .font(.subheadline.weight(.semibold))
                .frame(minWidth: 72, minHeight: 40)
                .foregroundStyle(on ? Color.white : Theme.brand)
                .background(Capsule().fill(on ? Theme.brand : Color.clear))
                .overlay(Capsule().stroke(on ? Theme.brand : Color(.separator)))
        }
        .buttonStyle(.borderless)
    }

    private func update(_ round: Round, _ i: Int, _ change: (inout HoleScore) -> Void) {
        var next = round
        var h = next.scores[i]
        change(&h)
        // 推桿不會比桿數多；三桿洞不記開球落點
        if let s = h.strokes, let p = h.putts, p > s { h.putts = s }
        if h.par < 4 { h.fairway = nil }
        next.scores[i] = h
        rounds.save(next)
    }

    // MARK: 記分卡與總結

    @ViewBuilder
    private func summarySections(_ round: Round, _ s: Scoring.Stats) -> some View {
        Section("記分卡") {
            ScrollView(.horizontal, showsIndicators: false) {
                VStack(alignment: .leading, spacing: 12) {
                    ScoreCardGrid(round: round, from: 0) { k in index = k; mode = 0 }
                    if round.holes == 18 {
                        ScoreCardGrid(round: round, from: 9) { k in index = k; mode = 0 }
                    }
                }
                .padding(.vertical, 4)
            }
        }

        Section("這場總結") {
            if s.played == 0 {
                Text("還沒有記任何一洞。").foregroundStyle(.secondary)
            } else {
                HStack(alignment: .firstTextBaseline, spacing: 4) {
                    if s.played < round.holes { Text("已打 \(s.played) 洞・").font(.subheadline) }
                    Text("\(s.strokes)").font(.largeTitle.weight(.bold).monospacedDigit())
                    Text("桿（\(Scoring.toParText(s.toPar))）").font(.subheadline)
                }
                if let f = s.front, let b = s.back { Text("前九 \(f)・後九 \(b)").font(.subheadline) }
                Text(distText(s)).font(.subheadline).foregroundStyle(.secondary)
                ForEach(Scoring.statLines(s), id: \.self) { line in Text(line).font(.subheadline) }
            }
        }

        let tips = Scoring.insights(s)
        if !tips.isEmpty {
            Section("下次練習") {
                ForEach(tips) { t in
                    VStack(alignment: .leading, spacing: 3) {
                        Text(t.title).font(.subheadline.weight(.bold))
                        Text(t.detail).font(.caption).foregroundStyle(.secondary)
                        Text(t.drill).font(.footnote)
                    }
                    .padding(.vertical, 2)
                }
            }
        }

        Section("備註") {
            TextField("天氣、同組球友、今天的感覺…", text: $note, axis: .vertical)
                .lineLimit(2...5)
                .onSubmit { saveNote(round) }
            if note != round.note {
                Button("儲存備註") { saveNote(round) }
            }
        }

        Section {
            if round.finishedAt == nil {
                Button("打完了，存成完賽") {
                    var next = round
                    next.finishedAt = Date()
                    if rounds.save(next) { UIApplication.shared.isIdleTimerDisabled = false }
                }
            } else {
                Button("改回進行中") {
                    var next = round
                    next.finishedAt = nil
                    if rounds.save(next) { updateIdleTimer(next) }
                }
            }
            ShareLink(item: Scoring.text(round)) { Label("分享（Line 等）", systemImage: "square.and.arrow.up") }
            Button(copied ? "已複製，可以貼到 Line" : "複製文字") {
                UIPasteboard.general.string = Scoring.text(round)
                copied = true
            }
            Button("刪除這場", role: .destructive) { confirmDelete = true }
                .confirmationDialog("刪除這場記分？", isPresented: $confirmDelete, titleVisibility: .visible) {
                    Button("刪除", role: .destructive) {
                        rounds.delete(round.id)
                        dismiss()
                    }
                }
        }
    }

    private func saveNote(_ round: Round) {
        var next = round
        next.note = note
        rounds.save(next)
    }

    private func distText(_ s: Scoring.Stats) -> String {
        var parts: [String] = []
        if s.eagle > 0 { parts.append("老鷹以上 \(s.eagle)") }
        parts.append("小鳥 \(s.birdie)")
        parts.append("標準桿 \(s.parCount)")
        parts.append("柏忌 \(s.bogey)")
        parts.append("雙柏忌 \(s.double)")
        parts.append("更多 \(s.worse)")
        return parts.joined(separator: "・")
    }
}

/// 九洞一排的記分卡
private struct ScoreCardGrid: View {
    let round: Round
    let from: Int
    let onPick: (Int) -> Void

    var body: some View {
        let end = min(round.scores.count, from + 9)
        let part = Array(round.scores[from..<end])
        Grid(horizontalSpacing: 0, verticalSpacing: 6) {
            GridRow {
                Text("洞").font(.caption).foregroundStyle(.secondary).frame(width: 34, alignment: .leading)
                ForEach(0..<part.count, id: \.self) { k in
                    Button("\(round.holeNumber(from + k))") { onPick(from + k) }
                        .font(.caption.weight(.semibold))
                        .buttonStyle(.borderless)
                        .frame(width: 28)
                }
                Text(totalLabel).font(.caption.weight(.bold)).frame(width: 40)
            }
            GridRow {
                Text("標準").font(.caption).foregroundStyle(.secondary).frame(width: 34, alignment: .leading)
                ForEach(0..<part.count, id: \.self) { k in
                    Text("\(part[k].par)").font(.caption.monospacedDigit()).frame(width: 28)
                }
                Text(sum(part.map { Optional($0.par) })).font(.caption.weight(.bold)).frame(width: 40)
            }
            GridRow {
                Text("桿數").font(.caption).foregroundStyle(.secondary).frame(width: 34, alignment: .leading)
                ForEach(0..<part.count, id: \.self) { k in
                    Text(part[k].strokes.map { "\($0)" } ?? "")
                        .font(.subheadline.weight(.bold).monospacedDigit())
                        .foregroundStyle(color(part[k]))
                        .frame(width: 28)
                }
                Text(sum(part.map(\.strokes))).font(.subheadline.weight(.bold)).frame(width: 40)
            }
            GridRow {
                Text("推桿").font(.caption).foregroundStyle(.secondary).frame(width: 34, alignment: .leading)
                ForEach(0..<part.count, id: \.self) { k in
                    Text(part[k].putts.map { "\($0)" } ?? "").font(.caption.monospacedDigit()).frame(width: 28)
                }
                Text(sum(part.map(\.putts))).font(.caption.weight(.bold)).frame(width: 40)
            }
        }
    }

    private var totalLabel: String {
        round.holes == 18 ? (from == 0 ? "前九" : "後九") : "合計"
    }

    private func sum(_ values: [Int?]) -> String {
        let nums = values.compactMap { $0 }
        return nums.isEmpty ? "—" : "\(nums.reduce(0, +))"
    }

    private func color(_ h: HoleScore) -> Color {
        guard let s = h.strokes else { return .primary }
        if s < h.par { return Color(hex: 0xC8362B) }
        if s > h.par + 1 { return Theme.amber }
        if s > h.par { return Theme.brand }
        return .primary
    }
}
