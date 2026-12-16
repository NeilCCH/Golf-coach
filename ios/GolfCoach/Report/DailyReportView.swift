import SwiftUI
import UIKit

/// 每日練習報告：一鍵分享到 Line、複製文字或存成 PDF
struct DailyReportView: View {
    @EnvironmentObject private var store: ShotStore
    @EnvironmentObject private var sims: SimStore
    @EnvironmentObject private var profileStore: ProfileStore
    @State private var day: Date?
    @State private var copied = false
    @State private var pdfURL: URL?

    private var days: [Date] { DailyReport.practiceDays(shots: store.shots, sims: sims.sessions) }

    private var selected: Date? {
        if let day { return day }
        let today = DailyReport.startOfDay(Date())
        return days.contains(today) ? today : days.first
    }

    var body: some View {
        List {
            if let selected {
                let report = DailyReport.build(day: selected, shots: store.shots, sims: sims.sessions,
                                               profileDriverCarry: profileStore.profile?.driverCarry)
                Section {
                    Picker("日期", selection: Binding(get: { selected }, set: { day = $0 })) {
                        ForEach(days, id: \.self) { d in
                            Text(DailyReport.label(d) + (Calendar.current.isDateInToday(d) ? " 今天" : "")).tag(d)
                        }
                    }
                    Text(report.summary).font(.subheadline)
                }

                if let f = report.focus {
                    Section("今天最該先改") {
                        VStack(alignment: .leading, spacing: 4) {
                            Text(f.title).font(.headline)
                            Text(ClubNames.display(f.club)).font(.caption).foregroundStyle(.secondary)
                            if let how = f.how { Text("下次練習：\(how)").font(.subheadline) }
                        }
                        .listRowBackground(Theme.amberBackground)
                    }
                }

                ForEach(report.clubs) { c in
                    Section {
                        ForEach(DailyReport.distanceLines(c), id: \.self) { Text($0).font(.subheadline.weight(.semibold)) }
                        if let s = c.sim {
                            Text(DailyReport.simLine(s)).font(.subheadline)
                            if !s.issues.isEmpty {
                                Text("模擬器看到的問題：" + s.issues.joined(separator: "；")).font(.subheadline)
                            }
                        }
                        if let v = c.video {
                            Text(DailyReport.videoLine(v)).font(.subheadline)
                            if let h = DailyReport.headlineLine(v) { Text(h).font(.subheadline) }
                        }
                    } header: {
                        HStack(spacing: 8) {
                            ClubArtView(club: c.club, width: 28)
                            Text(c.name).font(.headline).foregroundStyle(.primary)
                        }
                        .textCase(nil)
                    }
                }

                Section {
                    ShareLink(item: report.text) {
                        Label("分享（Line 等）", systemImage: "square.and.arrow.up")
                    }
                    Button {
                        UIPasteboard.general.string = report.text
                        copied = true
                    } label: {
                        Label(copied ? "已複製" : "複製文字", systemImage: "doc.on.doc")
                    }
                    Button {
                        pdfURL = ReportPDF.make(report)
                    } label: {
                        Label("存成 PDF", systemImage: "doc.richtext")
                    }
                } footer: {
                    Text("距離：有模擬器數據時用實測平均；只有影片時用揮速換算的範圍，僅供參考。")
                }
            } else {
                Text("還沒有練習紀錄。拍幾球或輸入模擬器數據後，這裡會整理成報告。")
                    .foregroundStyle(.secondary)
            }
        }
        .navigationTitle("練習報告")
        .navigationBarTitleDisplayMode(.inline)
        .onChange(of: day) { _, _ in copied = false }
        .sheet(item: Binding(get: { pdfURL.map(IdentifiedURL.init) }, set: { pdfURL = $0?.url })) { item in
            ActivityView(items: [item.url])
        }
    }
}

struct IdentifiedURL: Identifiable {
    let url: URL
    var id: String { url.path }
}

enum ReportPDF {
    /// 報告文字排成 A4 PDF（自動分頁），存到暫存資料夾
    static func make(_ report: DailyReport) -> URL? {
        let formatter = UISimpleTextPrintFormatter(text: report.text)
        formatter.font = .systemFont(ofSize: 12)
        formatter.perPageContentInsets = UIEdgeInsets(top: 48, left: 42, bottom: 48, right: 42)
        let renderer = UIPrintPageRenderer()
        renderer.addPrintFormatter(formatter, startingAtPageAt: 0)
        let page = CGRect(x: 0, y: 0, width: 595, height: 842)
        renderer.setValue(page, forKey: "paperRect")
        renderer.setValue(page, forKey: "printableRect")

        let data = NSMutableData()
        UIGraphicsBeginPDFContextToData(data, page, nil)
        for i in 0..<renderer.numberOfPages {
            UIGraphicsBeginPDFPage()
            renderer.drawPage(at: i, in: UIGraphicsGetPDFContextBounds())
        }
        UIGraphicsEndPDFContext()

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
