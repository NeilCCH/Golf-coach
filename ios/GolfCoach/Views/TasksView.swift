import SwiftUI

/// 練習任務頁；focus 有值時只看那一個任務
struct TasksRoute: Hashable {
    var focus: UUID?
}

/// 報告裡每一項建議下面的按鈕
struct SaveTaskButton: View {
    let item: DailyReport.CoachItem
    let club: String
    let day: Date

    @EnvironmentObject private var tasks: TaskStore
    @EnvironmentObject private var store: ShotStore
    @EnvironmentObject private var sims: SimStore

    var body: some View {
        if let existing = PracticeTasks.sameActive(tasks.tasks, club: club, title: item.title) {
            NavigationLink(value: TasksRoute(focus: existing.id)) {
                Text("已在練習任務 ›").font(.caption).foregroundStyle(.secondary)
            }
        } else {
            Button {
                tasks.save(PracticeTasks.task(from: item, club: club, day: day, shots: store.shots, sims: sims.sessions))
            } label: {
                Label("存成練習任務", systemImage: "plus.circle").font(.caption.weight(.semibold))
            }
            .buttonStyle(.bordered)
            .controlSize(.small)
        }
    }
}

/// 練習任務清單
struct TasksView: View {
    var focus: UUID?

    @EnvironmentObject private var tasks: TaskStore
    @State private var showDone = false

    var body: some View {
        let active = tasks.active
        let done = tasks.tasks.filter(\.isDone).sorted { ($0.doneAt ?? .distantPast) > ($1.doneAt ?? .distantPast) }
        List {
            if let focus {
                if let t = tasks.task(id: focus) {
                    TaskDetailSection(task: t)
                } else {
                    Text("找不到這個任務，可能已被刪除。").foregroundStyle(.secondary)
                }
            } else {
                if active.isEmpty {
                    Section {
                        Text("還沒有練習任務。在每日練習報告的建議下面按「存成練習任務」，或在五球練習頁新增。之後同一支桿的練習會自動複測，和存任務那天比較。")
                            .font(.subheadline)
                    }
                }
                ForEach(active) { t in TaskDetailSection(task: t) }
                if !done.isEmpty {
                    Section {
                        Button(showDone ? "收起已完成" : "看已完成（\(done.count)）") { showDone.toggle() }
                    }
                    if showDone {
                        ForEach(done) { t in TaskDetailSection(task: t) }
                    }
                }
            }
        }
        .navigationTitle("練習任務")
    }
}

/// 一個任務：練法、目標、基準與之後每次的複測、手動記錄
struct TaskDetailSection: View {
    let task: PracticeTask

    @EnvironmentObject private var tasks: TaskStore
    @EnvironmentObject private var store: ShotStore
    @EnvironmentObject private var sims: SimStore
    @State private var note = ""
    @State private var confirmDelete = false

    var body: some View {
        Section {
            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 10) {
                    ClubArtView(club: task.club, width: 26)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(task.title).font(.headline)
                        Text(subtitle).font(.caption).foregroundStyle(.secondary)
                    }
                }
                if !task.drill.isEmpty { infoRow("練習", task.drill.joined(separator: "；")) }
                infoRow("每次", "\(task.balls) 球")
                if let t = task.target { infoRow("目標", t) }
            }
            .padding(.vertical, 4)

            progress

            ForEach(task.notes) { n in
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(DailyReport.shortDay(n.day)).font(.caption.monospacedDigit()).foregroundStyle(.secondary)
                    Text(n.text).font(.subheadline)
                }
            }

            if !task.isDone {
                HStack {
                    TextField("例如：10 球有 7 球打點在中間", text: $note)
                    Button("記錄") { addNote() }
                        .buttonStyle(.borderless)
                        .disabled(note.trimmingCharacters(in: .whitespaces).isEmpty)
                }
            }

            Button(task.isDone ? "改回進行中" : "完成") { toggleDone() }
            Button("重新開始（用最近的數字當基準）") { restart() }
            Button("刪除", role: .destructive) { confirmDelete = true }
                .confirmationDialog("刪除這個練習任務？", isPresented: $confirmDelete, titleVisibility: .visible) {
                    Button("刪除", role: .destructive) { tasks.delete(task.id) }
                }
        }
    }

    private var subtitle: String {
        var parts = [ClubNames.display(task.club), task.source, "\(DailyReport.label(DailyReport.startOfDay(task.createdAt))) 開始"]
        if let d = task.doneAt { parts.append("\(DailyReport.label(DailyReport.startOfDay(d))) 完成") }
        return parts.joined(separator: "・")
    }

    @ViewBuilder
    private var progress: some View {
        if let metric = task.metric {
            let list = PracticeTasks.attempts(task, shots: store.shots, sims: sims.sessions)
            VStack(alignment: .leading, spacing: 8) {
                Text("複測指標：\(metric.label)（\(metric.from)）").font(.caption).foregroundStyle(.secondary)
                if let base = task.baseline {
                    progressRow(day: "基準 \(DailyReport.shortDay(base.day))", value: PracticeTasks.format(metric, base.value)) {
                        Text(base.conditions.joined(separator: "・")).font(.caption).foregroundStyle(.secondary)
                    }
                } else {
                    Text("存任務當天沒有資料，下次練習會成為第一筆。").font(.caption).foregroundStyle(.secondary)
                }
                ForEach(list) { a in
                    progressRow(day: DailyReport.shortDay(a.day), value: PracticeTasks.format(metric, a.value)) {
                        attemptNote(a)
                    }
                }
                if list.isEmpty {
                    Text("還沒有之後的練習。下次用\(ClubNames.display(task.club))練習（\(metric == .ratio ? "錄影並分析" : "記錄模擬器數據")），這裡會自動複測。")
                        .font(.caption).foregroundStyle(.secondary)
                }
            }
            .padding(.vertical, 4)
        } else {
            Text("這項建議沒辦法自動量，練完請手動記一筆結果。").font(.caption).foregroundStyle(.secondary)
        }
    }

    private func progressRow<Trailing: View>(day: String, value: String, @ViewBuilder note: () -> Trailing) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Text(day).font(.subheadline).frame(width: 74, alignment: .leading)
            Text(value).font(.subheadline.weight(.bold).monospacedDigit()).frame(width: 64, alignment: .leading)
            note()
            Spacer(minLength: 0)
        }
    }

    private func attemptNote(_ a: PracticeTasks.Attempt) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack(spacing: 6) {
                if !a.delta.isEmpty {
                    Text("\(a.trend.label) \(a.delta)").font(.caption.weight(.semibold)).foregroundStyle(trendColor(a.trend))
                }
                if a.met == true {
                    Text("達標").font(.caption2.weight(.bold)).foregroundStyle(Color(hex: 0x1F7A45))
                        .padding(.horizontal, 6).padding(.vertical, 1)
                        .background(Capsule().fill(Color(hex: 0xE3F4E9)))
                }
            }
            ForEach(a.differs, id: \.self) { d in
                Text("條件不同：\(d)").font(.caption2).foregroundStyle(Theme.amber)
            }
        }
    }

    private func trendColor(_ t: PracticeTasks.Trend) -> Color {
        switch t {
        case .better: return Color(hex: 0x1F7A45)
        case .worse: return Color(hex: 0xC8362B)
        case .same: return .secondary
        }
    }

    private func infoRow(_ label: String, _ text: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Text(label).font(.caption).foregroundStyle(.secondary).frame(width: 34, alignment: .leading)
            Text(text).font(.subheadline).fixedSize(horizontal: false, vertical: true)
        }
    }

    private func addNote() {
        let text = note.trimmingCharacters(in: .whitespaces)
        guard !text.isEmpty else { return }
        var next = task
        next.notes.append(PracticeTask.Note(day: DailyReport.startOfDay(Date()), text: text))
        tasks.save(next)
        note = ""
    }

    private func toggleDone() {
        var next = task
        next.doneAt = task.isDone ? nil : Date()
        tasks.save(next)
    }

    /// 重新開始：用今天（或最近一次）的數字當新的基準
    private func restart() {
        var next = task
        next.doneAt = nil
        next.createdAt = Date()
        if let metric = task.metric {
            var days: [Date] = [DailyReport.startOfDay(Date())]
            let list = PracticeTasks.attempts(task, shots: store.shots, sims: sims.sessions)
            for a in list.reversed() { days.append(a.day) }
            for d in days {
                if let m = PracticeTasks.measure(metric, day: d, club: task.club, shots: store.shots, sims: sims.sessions) {
                    next.baseline = PracticeTask.Baseline(day: d, value: m.value, n: m.n, conditions: m.conditions)
                    break
                }
            }
        }
        tasks.save(next)
    }
}

/// 五球練習頁：這支桿進行中的任務、這天的數字，以及新增任務
struct ClubTasksSection: View {
    let club: String
    let day: Date

    @EnvironmentObject private var tasks: TaskStore
    @EnvironmentObject private var store: ShotStore
    @EnvironmentObject private var sims: SimStore
    @State private var adding = false
    @State private var metric: TaskMetric?

    var body: some View {
        let active = tasks.active.filter { $0.club == club }
        let metrics = PracticeTasks.availableMetrics(day: day, club: club, shots: store.shots, sims: sims.sessions)
        Section {
            if active.isEmpty {
                Text("這支桿目前沒有進行中的任務。").font(.subheadline).foregroundStyle(.secondary)
            }
            ForEach(active) { t in
                NavigationLink(value: TasksRoute(focus: t.id)) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(t.title).font(.subheadline.weight(.semibold))
                        Text(summary(t)).font(.caption).foregroundStyle(.secondary)
                    }
                }
            }
            if adding {
                Picker("要改善的指標", selection: $metric) {
                    Text("請選擇").tag(TaskMetric?.none)
                    ForEach(metrics) { m in
                        Text(optionLabel(m)).tag(TaskMetric?.some(m))
                    }
                }
                Button("新增，用這天當基準") { add() }
                    .disabled(metric == nil || isTaken(metric))
                Button("取消") { adding = false }
            } else if !metrics.isEmpty {
                Button("＋ 新增任務") { adding = true }
            }
        } header: {
            Text("練習任務")
        }
    }

    private func summary(_ t: PracticeTask) -> String {
        guard let metric = t.metric else { return "手動記錄" }
        guard let m = PracticeTasks.measure(metric, day: day, club: club, shots: store.shots, sims: sims.sessions) else {
            return "這天沒有可量的資料"
        }
        var text = "這天 \(PracticeTasks.format(metric, m.value))"
        if let base = t.baseline {
            if DailyReport.startOfDay(base.day) == DailyReport.startOfDay(day) {
                text += "（基準）"
            } else {
                text += "・基準 \(PracticeTasks.format(metric, base.value))"
            }
        }
        if PracticeTasks.goalMet(metric, PracticeTasks.roundTo(m.value, metric.digits), club: club) == true { text += "・達標" }
        return text
    }

    private func optionLabel(_ m: TaskMetric) -> String {
        let value = PracticeTasks.measure(m, day: day, club: club, shots: store.shots, sims: sims.sessions)?.value
        let taken = isTaken(m) ? "・已有任務" : ""
        return "\(m.label)（這天 \(value.map { PracticeTasks.format(m, $0) } ?? "—")）\(taken)"
    }

    private func isTaken(_ m: TaskMetric?) -> Bool {
        guard let m else { return false }
        return PracticeTasks.sameActive(tasks.tasks, club: club, title: PracticeTasks.title(for: m)) != nil
    }

    private func add() {
        guard let m = metric, !isTaken(m) else { return }
        tasks.save(PracticeTasks.task(metric: m, club: club, day: day, shots: store.shots, sims: sims.sessions))
        adding = false
        metric = nil
    }
}
