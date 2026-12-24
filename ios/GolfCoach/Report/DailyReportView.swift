import SwiftUI
import UIKit

/// 每日練習報告（手機版面）：一鍵分享到 Line、複製文字或存成 A4 PDF
struct DailyReportView: View {
    @EnvironmentObject private var store: ShotStore
    @EnvironmentObject private var sims: SimStore
    @EnvironmentObject private var profileStore: ProfileStore
    @State private var day: Date?
    @State private var copied = false
    @State private var pdfURL: URL?
    /// 分享用的報告圖片（Line 收到的是圖，不是一大段文字）
    @State private var shareImage: SharedImage?

    private var days: [Date] { DailyReport.practiceDays(shots: store.shots, sims: sims.sessions) }

    private var selected: Date? {
        if let day { return day }
        let today = DailyReport.startOfDay(Date())
        return days.contains(today) ? today : days.first
    }

    var body: some View {
        Group {
            if let selected {
                let report = DailyReport.build(day: selected, shots: store.shots, sims: sims.sessions,
                                               profileDriverCarry: profileStore.profile?.driverCarry)
                ScrollView {
                    VStack(spacing: 0) {
                        hero(report, selected: selected)
                        VStack(spacing: 14) {
                            SummaryCard(lines: report.summary)
                            if let f = report.focus { FocusCard(focus: f, clubName: ClubNames.display(f.club)) }
                            ForEach(report.clubs) { c in
                                ReportClubCard(club: c, day: selected)
                            }
                            if !report.menu.isEmpty { MenuCard(steps: report.menu) }
                            actions(report)
                        }
                        .padding(.horizontal, 16)
                        .padding(.top, -14)
                        .padding(.bottom, 32)
                    }
                }
                .background(Color(hex: 0xF5F4F0))
            } else {
                Text("還沒有練習紀錄。拍幾球或輸入模擬器數據後，這裡會整理成報告。")
                    .foregroundStyle(.secondary)
                    .padding()
            }
        }
        .navigationTitle("練習報告")
        .navigationBarTitleDisplayMode(.inline)
        .toolbarBackground(Theme.brand, for: .navigationBar)
        .toolbarBackground(.visible, for: .navigationBar)
        .toolbarColorScheme(.dark, for: .navigationBar)
        .onChange(of: day) { _, _ in copied = false }
        .sheet(item: Binding(get: { pdfURL.map(IdentifiedURL.init) }, set: { pdfURL = $0?.url })) { item in
            ActivityView(items: [item.url])
        }
        .sheet(item: $shareImage) { item in
            ActivityView(items: [item.image])
        }
    }

    private func hero(_ report: DailyReport, selected: Date) -> some View {
        let parts = DailyReport.dayParts(report.day)
        let index = days.firstIndex(of: selected) ?? 0
        return VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 4) {
                Menu {
                    Picker("日期", selection: Binding(get: { selected }, set: { day = $0 })) {
                        ForEach(days, id: \.self) { d in
                            Text(DailyReport.label(d) + (Calendar.current.isDateInToday(d) ? " 今天" : "")).tag(d)
                        }
                    }
                } label: {
                    HStack {
                        Text(DailyReport.label(selected) + (Calendar.current.isDateInToday(selected) ? " 今天" : ""))
                        Spacer()
                        Image(systemName: "chevron.down").font(.caption)
                    }
                    .font(.subheadline)
                    .foregroundStyle(.white)
                    .padding(.horizontal, 12)
                    .frame(minHeight: 40)
                    .background(RoundedRectangle(cornerRadius: 10).fill(.white.opacity(0.08)))
                    .overlay(RoundedRectangle(cornerRadius: 10).stroke(.white.opacity(0.28)))
                }
                .accessibilityLabel("選擇日期")
                Button { day = days[index + 1] } label: {
                    Image(systemName: "chevron.left").frame(width: 44, height: 44)
                }
                .disabled(index >= days.count - 1)
                .accessibilityLabel("前一次練習")
                Button { day = days[index - 1] } label: {
                    Image(systemName: "chevron.right").frame(width: 44, height: 44)
                }
                .disabled(index <= 0)
                .accessibilityLabel("後一次練習")
            }
            .tint(.white)

            Text("每日練習報告")
                .font(.footnote.weight(.bold))
                .tracking(1.5)
                .foregroundStyle(Theme.gold)
            HStack(alignment: .firstTextBaseline, spacing: 10) {
                Text(parts.big).font(.system(size: 44, weight: .bold)).monospacedDigit()
                Text(parts.sub).font(.subheadline).foregroundStyle(Color(hex: 0xC9D1E3))
            }
            .foregroundStyle(.white)
            HStack(spacing: 8) {
                HeroStat(label: "模擬器", value: report.simSessions, unit: "場")
                HeroStat(label: "球數", value: report.simShots, unit: "球")
                HeroStat(label: "影片", value: report.videoCount, unit: "支")
            }
        }
        .padding(.horizontal, 20)
        .padding(.top, 8)
        .padding(.bottom, 30)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.brand)
    }

    private func actions(_ report: DailyReport) -> some View {
        VStack(spacing: 10) {
            Button {
                shareImage = ReportShareImage.make(report).map(SharedImage.init)
            } label: {
                Text("分享圖片（Line 等）")
                    .font(.headline)
                    .frame(maxWidth: .infinity, minHeight: 50)
                    .background(RoundedRectangle(cornerRadius: 14).fill(Theme.brand))
                    .foregroundStyle(.white)
            }
            HStack(spacing: 10) {
                Button {
                    UIPasteboard.general.string = report.text
                    copied = true
                } label: {
                    Text(copied ? "已複製" : "複製文字").outlined()
                }
                Button {
                    pdfURL = ReportPDF.make(report)
                } label: {
                    Text("存成 PDF").outlined()
                }
            }
            Text("Carry 與 Total 以模擬器實測為準；只有影片時，距離由桿頭速度換算，僅供參考。")
                .font(.caption)
                .foregroundStyle(.secondary)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.top, 4)
    }
}

private extension Text {
    func outlined() -> some View {
        self.font(.subheadline.weight(.medium))
            .frame(maxWidth: .infinity, minHeight: 46)
            .foregroundStyle(Theme.brand)
            .overlay(RoundedRectangle(cornerRadius: 14).stroke(Theme.brand, lineWidth: 1.5))
    }
}

private struct HeroStat: View {
    let label: String
    let value: Int
    let unit: String

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(label).font(.caption).foregroundStyle(Color(hex: 0xC9D1E3))
            HStack(alignment: .firstTextBaseline, spacing: 3) {
                Text("\(value)").font(.title2.weight(.bold)).monospacedDigit()
                Text(unit).font(.footnote)
            }
            .foregroundStyle(.white)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 12)
        .padding(.vertical, 10)
        .background(RoundedRectangle(cornerRadius: 12).fill(.white.opacity(0.1)))
    }
}

private struct FocusCard: View {
    let focus: DailyReport.Focus
    let clubName: String
    private let ink = Color(hex: 0x4A2406)

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text("今天最該先改").font(.caption.weight(.bold)).tracking(1.4).foregroundStyle(Theme.amber)
            Text(focus.title).font(.title3.weight(.bold)).foregroundStyle(ink)
            Text(clubName).font(.caption).foregroundStyle(Theme.amber)
            if let how = focus.how { Text("下次練習：\(how)").font(.subheadline).foregroundStyle(ink) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(18)
        .background(RoundedRectangle(cornerRadius: 16).fill(Theme.amberBackground))
        .shadow(color: Theme.brand.opacity(0.08), radius: 4, y: 2)
    }
}

/// 一支桿的卡片（手機版面）
private struct ReportClubCard: View {
    let club: DailyReport.ClubDay
    let day: Date

    var body: some View {
        let c = club
        VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 12) {
                ClubArtView(club: c.club, width: 34)
                VStack(alignment: .leading, spacing: 0) {
                    Text(c.name).font(.title3.weight(.bold)).foregroundStyle(Color(hex: 0x16223D))
                    Text(ReportFormat.meta(c, sessions: false)).font(.caption).foregroundStyle(.secondary)
                }
                Spacer()
                if let d = DailyReport.carryDelta(c) { DeltaBadge(delta: d) }
            }
            if let dist = ReportFormat.distance(c) {
                HStack(spacing: 10) {
                    DistanceTile(title: dist.estimated ? "估計 Carry" : "今天 Carry", value: dist.carry,
                                 note: dist.estimated ? "影片換算，僅供參考" : historyNote(c.history.carry))
                    if let total = dist.total {
                        DistanceTile(title: "今天 Total", value: total, note: historyNote(c.history.total))
                    }
                }
            }
            if let s = c.sim {
                HStack {
                    SmallNumber(value: ReportFormat.n1(s.clubSpeed), label: "桿頭 mph")
                    SmallNumber(value: ReportFormat.n1(s.ballSpeed), label: "球速 mph")
                    SmallNumber(value: ReportFormat.n2(s.smash), label: "擊球效率")
                }
                if let flight = s.ballFlight {
                    Text("主要球路：\(flight)").font(.footnote).foregroundStyle(.secondary)
                }
            }
            if let v = c.video {
                if let t = v.tempo { ReportTempoBar(tempo: t) } else {
                    Text("揮桿影片尚未分析").font(.footnote).foregroundStyle(.secondary)
                }
            }
            CompareRow(club: c)
            CoachList(items: c.coach, club: c.club, day: day)
            EquipmentList(notes: c.equipment)
            if let v = c.video, v.count >= 2 {
                Divider()
                NavigationLink(value: PracticeRoute(day: day, club: c.club)) {
                    Label("挑五球細看", systemImage: "square.stack.3d.up")
                        .font(.subheadline.weight(.bold))
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(18)
        .background(RoundedRectangle(cornerRadius: 16).fill(.white))
    }

    /// 「累積平均 206」：累積比今天多球才顯示
    private func historyNote(_ value: Double?) -> String? {
        guard DailyReport.showsHistory(club), let value else { return nil }
        return "累積平均 \(ReportFormat.n0(value))"
    }
}

private struct DistanceTile: View {
    let title: String
    let value: String
    let note: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(title).font(.caption).foregroundStyle(.secondary)
            HStack(alignment: .firstTextBaseline, spacing: 3) {
                Text(value).font(.system(size: 30, weight: .bold)).monospacedDigit().foregroundStyle(Theme.brand)
                    .minimumScaleFactor(0.6).lineLimit(1)
                Text("碼").font(.caption).foregroundStyle(.secondary)
            }
            if let note { Text(note).font(.caption).foregroundStyle(.secondary) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 12)
        .padding(.vertical, 10)
        .background(RoundedRectangle(cornerRadius: 12).fill(Color(hex: 0xF5F4F0)))
    }
}

private struct SmallNumber: View {
    let value: String
    let label: String

    var body: some View {
        VStack(spacing: 0) {
            Text(value).font(.headline).monospacedDigit().foregroundStyle(Color(hex: 0x16223D))
            Text(label).font(.caption).foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity)
    }
}

private struct SummaryCard: View {
    let lines: [String]

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("今日總評").font(.footnote.weight(.bold)).tracking(1.4).foregroundStyle(Theme.brand)
            ForEach(lines, id: \.self) { Text($0).font(.subheadline) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(18)
        .background(RoundedRectangle(cornerRadius: 16).fill(.white))
    }
}

private struct MenuCard: View {
    let steps: [DailyReport.MenuStep]

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("下次練習菜單").font(.footnote.weight(.bold)).tracking(1.4).foregroundStyle(Theme.brand)
            ForEach(Array(steps.enumerated()), id: \.offset) { i, m in
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text("\(i + 1).").font(.subheadline.weight(.bold)).foregroundStyle(Theme.brand)
                    VStack(alignment: .leading, spacing: 2) {
                        HStack(alignment: .firstTextBaseline) {
                            Text(m.title).font(.subheadline.weight(.semibold))
                            Spacer(minLength: 8)
                            if let balls = m.balls { Text(balls).font(.caption).foregroundStyle(.secondary) }
                        }
                        Text(m.detail).font(.footnote).foregroundStyle(.secondary)
                    }
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(18)
        .background(RoundedRectangle(cornerRadius: 16).fill(.white))
    }
}

/// 跟上次比：變好綠色、變差橘色（手機與 PDF 共用）
struct CompareRow: View {
    let club: DailyReport.ClubDay
    var paper = false

    var body: some View {
        let items = DailyReport.compareItems(club)
        if let p = club.previous, !items.isEmpty {
            FlowLayout(spacing: 6) {
                Text("比上次（\(DailyReport.shortDay(p.day))）").foregroundStyle(.secondary)
                ForEach(items) { it in
                    let color: Color = it.better == true ? Color(hex: 0x1F6B3A) : it.better == false ? Theme.amber : Color(hex: 0x3A4256)
                    let bg: Color = it.better == true ? Color(hex: 0xE2F0E6) : it.better == false ? Theme.amberBackground : Color(hex: 0xF5F4F0)
                    let arrow = it.better == true ? " ▲" : it.better == false ? " ▼" : ""
                    (Text("\(it.label) ") + Text(it.text).bold() + Text(arrow))
                        .foregroundStyle(color)
                        .padding(.horizontal, 9)
                        .padding(.vertical, 3)
                        .background(Capsule().fill(bg))
                }
            }
            .font(paper ? .system(size: 8) : .caption)
        }
    }
}

/// 教練回饋卡片（手機與 PDF 共用）
struct CoachList: View {
    let items: [DailyReport.CoachItem]
    var paper = false
    /// 手機版面給球桿和日期，每項建議下面會有「存成練習任務」
    var club: String? = nil
    var day: Date? = nil

    var body: some View {
        if !items.isEmpty {
            VStack(alignment: .leading, spacing: paper ? 8 : 10) {
                ForEach(items) { it in
                    VStack(alignment: .leading, spacing: paper ? 4 : 6) {
                        HStack(alignment: .top, spacing: 8) {
                            Text(it.title).font(paper ? .system(size: 10, weight: .bold) : .subheadline.weight(.bold))
                                .foregroundStyle(Color(hex: 0x16223D))
                            Spacer(minLength: 4)
                            Text(it.source + (it.count > 1 ? "・\(it.count) 次" : ""))
                                .font(paper ? .system(size: 7.5) : .caption2)
                                .foregroundStyle(Theme.brand)
                                .padding(.horizontal, 6)
                                .padding(.vertical, 2)
                                .background(RoundedRectangle(cornerRadius: 5).fill(Theme.brandBackground))
                        }
                        if !it.evidence.isEmpty { row("依據", it.evidence.joined(separator: "；")) }
                        if !it.drill.isEmpty { row("練習", it.drill.joined(separator: "；")) }
                        if let t = it.target { row("下次檢查", t, strong: true) }
                        if !paper, let club, let day {
                            SaveTaskButton(item: it, club: club, day: day).padding(.top, 2)
                        }
                    }
                    .padding(paper ? 9 : 12)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(RoundedRectangle(cornerRadius: 10).fill(it.severity == .high ? Color(hex: 0xFDF3EA) : Color(hex: 0xF7F6F2)))
                    .overlay(RoundedRectangle(cornerRadius: 10).stroke(it.severity == .high ? Color(hex: 0xF2DCC6) : Color(hex: 0xECE9E1)))
                }
            }
        }
    }

    private func row(_ label: String, _ text: String, strong: Bool = false) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            Text(label)
                .font(paper ? .system(size: 8, weight: strong ? .bold : .regular) : .caption.weight(strong ? .bold : .regular))
                .foregroundStyle(strong ? Theme.brand : Color.secondary)
                .frame(width: paper ? 40 : 56, alignment: .leading)
            Text(text)
                .font(paper ? .system(size: 8.5, weight: strong ? .semibold : .regular) : .footnote.weight(strong ? .semibold : .regular))
                .foregroundStyle(strong ? Color(hex: 0x16223D) : Color(hex: 0x3A4256))
                .fixedSize(horizontal: false, vertical: true)
        }
    }
}

/// 器材建議（手機與 PDF 共用）
struct EquipmentList: View {
    let notes: [EquipmentNote]
    var paper = false

    var body: some View {
        if !notes.isEmpty {
            VStack(alignment: .leading, spacing: 6) {
                ForEach(notes, id: \.self) { n in
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Text(DailyReport.equipmentLabel(n.kind))
                            .font(paper ? .system(size: 7.5, weight: .bold) : .caption2.weight(.bold))
                            .foregroundStyle(fg(n.kind))
                            .padding(.horizontal, 6)
                            .padding(.vertical, 2)
                            .background(RoundedRectangle(cornerRadius: 5).fill(bg(n.kind)))
                        Text(n.text)
                            .font(paper ? .system(size: 8.5) : .footnote)
                            .foregroundStyle(Color(hex: 0x3A4256))
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
            }
        }
    }

    private func fg(_ k: EquipmentNote.Kind) -> Color {
        switch k {
        case .try: return Color(hex: 0x1F6B3A)
        case .avoid: return Theme.amber
        case .later: return Theme.brand
        }
    }

    private func bg(_ k: EquipmentNote.Kind) -> Color {
        switch k {
        case .try: return Color(hex: 0xE2F0E6)
        case .avoid: return Theme.amberBackground
        case .later: return Theme.brandBackground
        }
    }
}

struct DeltaBadge: View {
    let delta: Int

    var body: some View {
        Text(delta > 0 ? "+\(delta) 碼" : "\(delta) 碼")
            .font(.footnote.weight(.bold))
            .monospacedDigit()
            .foregroundStyle(delta < 0 ? Theme.amber : Color(hex: 0x1F6B3A))
            .padding(.horizontal, 10)
            .padding(.vertical, 2)
            .background(Capsule().fill(delta < 0 ? Theme.amberBackground : Color(hex: 0xE2F0E6)))
    }
}

/// 上桿／下桿比例條（手機與 PDF 共用）
struct ReportTempoBar: View {
    let tempo: DailyReport.TempoPart
    var compact = false

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            GeometryReader { geo in
                let total = tempo.backswing + tempo.downswing
                let back = max(70, geo.size.width * tempo.backswing / total)
                HStack(spacing: 0) {
                    HStack(spacing: 6) {
                        Text("上桿")
                        Text(String(format: "%.2f", tempo.backswing)).bold().monospacedDigit()
                    }
                    .padding(.leading, 10)
                    .frame(width: min(back, geo.size.width - 44), alignment: .leading)
                    .frame(maxHeight: .infinity)
                    .background(Theme.brand)
                    .foregroundStyle(.white)
                    Text(String(format: "%.2f", tempo.downswing)).bold().monospacedDigit()
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                        .background(Color(hex: 0xC08A12))
                        .foregroundStyle(Color(hex: 0x1D2433))
                }
                .clipShape(RoundedRectangle(cornerRadius: 6))
            }
            .frame(height: compact ? 22 : 28)
            .font(.caption)
            (Text("節奏比 ") + Text(String(format: "%.1f : 1", tempo.ratio)).bold() + Text("（理想約 3 : 1）・\(DailyReport.tempoSource(tempo))"))
                .font(.caption)
                .foregroundStyle(.secondary)
        }
    }
}

/// 數字格式與距離選擇（手機與 PDF 共用）
enum ReportFormat {
    static func n0(_ v: Double) -> String { String(format: "%.0f", v) }
    static func n1(_ v: Double?) -> String { v.map { String(format: "%.1f", $0) } ?? "—" }
    static func n2(_ v: Double?) -> String { v.map { String(format: "%.2f", $0) } ?? "—" }

    /// 今天的距離：模擬器實測，沒有就用影片換算範圍
    static func distance(_ c: DailyReport.ClubDay) -> (carry: String, total: String?, estimated: Bool)? {
        if let s = c.sim, let carry = s.carry { return (n0(carry), s.total.map(n0), false) }
        if let e = c.video?.estimatedCarry { return ("\(n0(e.lo))–\(n0(e.hi))", nil, true) }
        return nil
    }

    static func meta(_ c: DailyReport.ClubDay, sessions: Bool) -> String {
        var parts: [String] = []
        if let s = c.sim { parts.append(sessions ? "模擬器 \(s.sessions) 場・\(s.shots) 球" : "模擬器 \(s.shots) 球") }
        if let v = c.video { parts.append("影片 \(v.count) 支") }
        return parts.joined(separator: "・")
    }
}

struct SharedImage: Identifiable {
    let id = UUID()
    let image: UIImage
}

struct IdentifiedURL: Identifiable {
    let url: URL
    var id: String { url.path }
}
