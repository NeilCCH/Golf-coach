import SwiftUI
import UIKit

/// 每日練習報告的 A4 版面（存成 PDF 用），和網頁列印版同一套設計
enum ReportPDF {
    static let page = CGRect(x: 0, y: 0, width: 595.2, height: 841.8)
    static let margin: CGFloat = 45

    /// 把報告排成 A4 PDF。抬頭、今天重點、每支球桿、頁尾各是一塊，
    /// 放不下的那塊整塊移到下一頁，不會從中間切開。
    @MainActor
    static func make(_ report: DailyReport) -> URL? {
        let width = page.width - margin * 2
        var blocks: [AnyView] = [AnyView(PaperHeader(report: report)), AnyView(PaperSummary(lines: report.summary))]
        if let f = report.focus {
            blocks.append(AnyView(PaperFocus(focus: f, clubName: ClubNames.display(f.club))))
        }
        for c in report.clubs {
            blocks.append(AnyView(PaperClub(club: c)))
            if !c.coach.isEmpty || !c.equipment.isEmpty || !DailyReport.compareItems(c).isEmpty {
                blocks.append(AnyView(PaperCoach(club: c)))
            }
        }
        if !report.menu.isEmpty { blocks.append(AnyView(PaperMenu(steps: report.menu))) }
        blocks.append(AnyView(PaperFooter()))

        let data = NSMutableData()
        var box = page
        guard let consumer = CGDataConsumer(data: data as CFMutableData),
              let ctx = CGContext(consumer: consumer, mediaBox: &box, nil) else { return nil }

        var y = margin
        var pageOpen = false
        for block in blocks {
            let renderer = ImageRenderer(content: block.frame(width: width).environment(\.colorScheme, .light))
            renderer.proposedSize = ProposedViewSize(width: width, height: nil)
            renderer.render { size, draw in
                let fits = y + size.height <= page.height - margin
                if !pageOpen || (!fits && y > margin) {
                    if pageOpen { ctx.endPDFPage() }
                    ctx.beginPDFPage(nil)
                    pageOpen = true
                    y = margin
                }
                ctx.saveGState()
                // PDF 座標原點在左下角
                ctx.translateBy(x: margin, y: page.height - y - size.height)
                draw(ctx)
                ctx.restoreGState()
                y += size.height + 18
            }
        }
        if pageOpen { ctx.endPDFPage() }
        ctx.closePDF()

        let f = DateFormatter()
        f.dateFormat = "yyyy-MM-dd"
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("練習報告-\(f.string(from: report.day)).pdf")
        do {
            try data.write(to: url, options: .atomic)
            return url
        } catch {
            return nil
        }
    }
}

private enum Paper {
    static let ink = Color(hex: 0x1D2433)
    static let deep = Color(hex: 0x16223D)
    static let muted = Color(hex: 0x5B6478)
    static let rule = Color(hex: 0xCFC7B6)
    static let hairline = Color(hex: 0xE3DDD0)
}

private struct PaperHeader: View {
    let report: DailyReport

    var body: some View {
        let parts = DailyReport.dayParts(report.day)
        let f = DateFormatter()
        f.dateFormat = "yyyyMMdd"
        return VStack(alignment: .leading, spacing: 14) {
            HStack {
                Text("高球教練").bold().foregroundStyle(Theme.brand)
                Text("DAILY PRACTICE REPORT").tracking(1.5)
                Spacer()
                Text("No. \(f.string(from: report.day))").monospacedDigit()
            }
            .font(.system(size: 8))
            .foregroundStyle(Paper.muted)
            Rectangle().fill(Theme.brand).frame(height: 2.5)
            HStack(alignment: .bottom) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("今天練了什麼").font(.system(size: 9, weight: .medium)).foregroundStyle(Theme.amber)
                    Text("每日練習報告").font(.system(size: 28, weight: .black)).foregroundStyle(Paper.deep)
                }
                Spacer()
                VStack(alignment: .trailing, spacing: 4) {
                    Text(parts.big).font(.system(size: 26, weight: .bold)).monospacedDigit().foregroundStyle(Theme.brand)
                    Text(parts.sub).font(.system(size: 8.5)).foregroundStyle(Paper.muted)
                }
            }
            VStack(spacing: 0) {
                Rectangle().fill(Paper.rule).frame(height: 0.75)
                HStack(spacing: 0) {
                    PaperStat(label: "模擬器", value: report.simSessions, unit: "場", first: true)
                    PaperStat(label: "模擬器球數", value: report.simShots, unit: "球")
                    PaperStat(label: "揮桿影片", value: report.videoCount, unit: "支")
                    PaperStat(label: "練習球桿", value: report.clubs.count, unit: "支")
                }
                Rectangle().fill(Paper.rule).frame(height: 0.75)
            }
        }
        .foregroundStyle(Paper.ink)
    }
}

private struct PaperStat: View {
    let label: String
    let value: Int
    let unit: String
    var first = false

    var body: some View {
        HStack(spacing: 0) {
            if !first { Rectangle().fill(Paper.hairline).frame(width: 0.75) }
            VStack(alignment: .leading, spacing: 0) {
                Text(label).font(.system(size: 8)).foregroundStyle(Paper.muted)
                HStack(alignment: .firstTextBaseline, spacing: 2) {
                    Text("\(value)").font(.system(size: 20, weight: .bold)).monospacedDigit().foregroundStyle(Paper.deep)
                    Text(unit).font(.system(size: 9)).foregroundStyle(Paper.muted)
                }
            }
            .padding(.leading, first ? 0 : 12)
            .padding(.vertical, 8)
            Spacer(minLength: 0)
        }
        .frame(maxWidth: .infinity)
    }
}

private struct PaperFocus: View {
    let focus: DailyReport.Focus
    let clubName: String

    var body: some View {
        let ink = Color(hex: 0x4A2406)
        VStack(alignment: .leading, spacing: 4) {
            Text("今天最該先改・\(clubName)").font(.system(size: 8.5, weight: .bold)).tracking(1).foregroundStyle(Theme.amber)
            Text(focus.title).font(.system(size: 14, weight: .bold)).foregroundStyle(ink)
            if let how = focus.how { Text("下次練習：\(how)").font(.system(size: 9.5)).foregroundStyle(ink) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 16)
        .padding(.vertical, 13)
        .background(RoundedRectangle(cornerRadius: 10).fill(Theme.amberBackground))
    }
}

private struct PaperClub: View {
    let club: DailyReport.ClubDay

    var body: some View {
        let c = club
        VStack(alignment: .leading, spacing: 12) {
            Rectangle().fill(Paper.rule).frame(height: 0.75)
            HStack(spacing: 14) {
                ClubArtView(club: c.club, width: 38)
                VStack(alignment: .leading, spacing: 0) {
                    Text(c.name).font(.system(size: 17, weight: .bold)).foregroundStyle(Paper.deep)
                    Text(ReportFormat.meta(c, sessions: true)).font(.system(size: 8.5)).foregroundStyle(Paper.muted)
                }
                Spacer()
                if let dist = ReportFormat.distance(c) {
                    HStack(alignment: .bottom, spacing: 18) {
                        BigNumber(label: dist.estimated ? "估計 Carry" : "今天平均 Carry", value: dist.carry, weight: .bold)
                        if let total = dist.total { BigNumber(label: "Total", value: total, weight: .medium) }
                    }
                }
            }
            if let today = c.sim?.carry, DailyReport.showsHistory(c), let hist = c.history.carry {
                HStack(spacing: 10) {
                    Text("累積平均 \(ReportFormat.n0(hist)) 碼（\(c.history.shots) 球）").font(.system(size: 8)).foregroundStyle(Paper.muted)
                    GeometryReader { geo in
                        let scale = max(today, hist) * 1.15
                        ZStack(alignment: .leading) {
                            Capsule().fill(Color(hex: 0xECE6D8))
                            Capsule().fill(Paper.rule).frame(width: geo.size.width * hist / scale)
                            Capsule().fill(Theme.brand.opacity(0.9)).frame(width: geo.size.width * today / scale)
                        }
                    }
                    .frame(height: 7)
                    if let d = DailyReport.carryDelta(c) { DeltaBadge(delta: d).scaleEffect(0.8) }
                }
            }
            HStack(alignment: .top, spacing: 20) {
                if let s = c.sim {
                    VStack(alignment: .leading, spacing: 0) {
                        SectionLabel("模擬器實測")
                        TableRow(item: "項目", today: "今天", history: "累積", header: true)
                        Rectangle().fill(Theme.brand).frame(height: 1)
                        TableRow(item: "桿頭速度 mph", today: ReportFormat.n1(s.clubSpeed), history: ReportFormat.n1(c.history.clubSpeed))
                        TableRow(item: "球速 mph", today: ReportFormat.n1(s.ballSpeed), history: ReportFormat.n1(c.history.ballSpeed))
                        TableRow(item: "擊球效率", today: ReportFormat.n2(s.smash), history: ReportFormat.n2(c.history.smash))
                        TableRow(item: "Carry 最遠最近差", today: s.carrySpread.map { "\(ReportFormat.n0($0)) 碼" } ?? "—", history: "—", last: true)
                        if let flight = s.ballFlight {
                            Text("主要球路：\(flight)").font(.system(size: 8.5)).foregroundStyle(Paper.muted).padding(.top, 6)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                if let v = c.video {
                    VStack(alignment: .leading, spacing: 6) {
                        SectionLabel("揮桿節奏")
                        if let t = v.tempo { ReportTempoBar(tempo: t, compact: true) } else {
                            Text("揮桿影片尚未分析").font(.system(size: 8.5)).foregroundStyle(Paper.muted)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
        }
        .foregroundStyle(Paper.ink)
    }
}

private struct PaperSummary: View {
    let lines: [String]

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text("今日總評").font(.system(size: 8.5, weight: .bold)).tracking(1.2).foregroundStyle(Theme.brand)
            ForEach(lines, id: \.self) { Text($0).font(.system(size: 9.5)).fixedSize(horizontal: false, vertical: true) }
        }
        .foregroundStyle(Paper.ink)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 14)
        .padding(.vertical, 11)
        .overlay(RoundedRectangle(cornerRadius: 10).stroke(Paper.rule, lineWidth: 0.75))
    }
}

/// 一支桿的比較、教練回饋與器材建議（接在 PaperClub 之後）
private struct PaperCoach: View {
    let club: DailyReport.ClubDay

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            CompareRow(club: club, paper: true)
            if !club.coach.isEmpty {
                SectionLabel("教練回饋")
                CoachList(items: club.coach, paper: true)
            }
            EquipmentList(notes: club.equipment, paper: true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

private struct PaperMenu: View {
    let steps: [DailyReport.MenuStep]

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Rectangle().fill(Paper.rule).frame(height: 0.75)
            Text("下次練習菜單").font(.system(size: 8.5, weight: .bold)).tracking(1.2).foregroundStyle(Theme.brand)
            ForEach(Array(steps.enumerated()), id: \.offset) { i, m in
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Text("\(i + 1).").font(.system(size: 9.5, weight: .bold)).foregroundStyle(Theme.brand)
                    VStack(alignment: .leading, spacing: 1) {
                        (Text(m.title).bold() + Text(m.balls.map { "（\($0)）" } ?? "").foregroundColor(Paper.muted))
                            .font(.system(size: 9.5))
                        Text(m.detail).font(.system(size: 8.5)).foregroundStyle(Color(hex: 0x3A4256))
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
            }
        }
        .foregroundStyle(Paper.ink)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

private struct BigNumber: View {
    let label: String
    let value: String
    let weight: Font.Weight

    var body: some View {
        VStack(alignment: .trailing, spacing: 0) {
            Text(label).font(.system(size: 8)).foregroundStyle(Paper.muted)
            HStack(alignment: .firstTextBaseline, spacing: 2) {
                Text(value).font(.system(size: 24, weight: weight)).monospacedDigit().foregroundStyle(Theme.brand)
                Text("碼").font(.system(size: 8.5)).foregroundStyle(Paper.muted)
            }
        }
    }
}

private struct SectionLabel: View {
    let text: String
    init(_ text: String) { self.text = text }

    var body: some View {
        Text(text).font(.system(size: 8.5, weight: .bold)).tracking(1.2).foregroundStyle(Theme.amber).padding(.bottom, 4)
    }
}

private struct TableRow: View {
    let item: String
    let today: String
    let history: String
    var header = false
    var last = false

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Text(item).frame(maxWidth: .infinity, alignment: .leading)
                Text(today).fontWeight(header ? .medium : .semibold).frame(width: 60, alignment: .trailing)
                Text(history).foregroundStyle(Paper.muted).frame(width: 52, alignment: .trailing)
            }
            .font(.system(size: 9))
            .monospacedDigit()
            .foregroundStyle(header ? Paper.muted : Paper.ink)
            .padding(.vertical, 5)
            if !header && !last { Rectangle().fill(Paper.hairline).frame(height: 0.75) }
        }
    }
}

private struct PaperFooter: View {
    var body: some View {
        VStack(spacing: 8) {
            Rectangle().fill(Theme.brand).frame(height: 2.5)
            HStack(alignment: .top) {
                Text("Carry 與 Total 以模擬器實測為準；只有影片時，距離由桿頭速度換算，僅供參考。節奏有自填設備數據時以自填為準。")
                    .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 20)
                Text("高球教練").bold().foregroundStyle(Theme.brand)
            }
            .font(.system(size: 8))
            .foregroundStyle(Paper.muted)
        }
    }
}
