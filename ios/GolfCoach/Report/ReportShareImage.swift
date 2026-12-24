import SwiftUI
import UIKit

/// 把每日報告畫成一張直式圖片，用來分享到 Line（對方直接看到圖，不是一大段文字）。
/// 版面與網頁版 web/src/report/shareImage.ts 相同：寬 1080 像素，高度依內容決定，只用黑體（系統字）。
enum ReportShareImage {
    @MainActor
    static func make(_ report: DailyReport) -> UIImage? {
        let renderer = ImageRenderer(content: ReportShareCard(report: report).frame(width: 390))
        renderer.scale = 1080 / 390
        renderer.isOpaque = true
        return renderer.uiImage
    }
}

/// 分享圖片的版面（只給 ImageRenderer 畫，不放在畫面上互動）
struct ReportShareCard: View {
    let report: DailyReport

    private static let bg = Color(hex: 0xF5F4F0)
    private static let muted = Color(hex: 0x5B6478)
    private static let heroSub = Color(hex: 0xC9D1E3)

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            hero
            VStack(alignment: .leading, spacing: 10) {
                if !report.summary.isEmpty {
                    card {
                        Text("今日總評").font(.system(size: 13, weight: .bold)).foregroundStyle(Theme.brand)
                        ForEach(report.summary, id: \.self) { line in
                            Text(line).font(.system(size: 12)).lineSpacing(3).fixedSize(horizontal: false, vertical: true)
                        }
                    }
                }
                if let f = report.focus {
                    card(Theme.amberBackground) {
                        Text("今天最該先改").font(.system(size: 10, weight: .bold)).foregroundStyle(Theme.amber)
                        Text(f.title).font(.system(size: 15, weight: .bold)).fixedSize(horizontal: false, vertical: true)
                        Text(ClubNames.display(f.club)).font(.system(size: 10)).foregroundStyle(Theme.amber)
                        if let how = f.how {
                            Text("下次練習：\(how)").font(.system(size: 11)).lineSpacing(2).fixedSize(horizontal: false, vertical: true)
                        }
                    }
                }
                ForEach(report.clubs) { c in club(c) }
                if !report.menu.isEmpty {
                    card {
                        Text("下次練習菜單").font(.system(size: 13, weight: .bold)).foregroundStyle(Theme.brand)
                        ForEach(Array(report.menu.enumerated()), id: \.offset) { i, m in
                            VStack(alignment: .leading, spacing: 2) {
                                Text("\(i + 1). \(m.title)\(m.balls.map { "（\($0)）" } ?? "")")
                                    .font(.system(size: 12, weight: .bold)).fixedSize(horizontal: false, vertical: true)
                                Text(m.detail).font(.system(size: 10.5)).foregroundStyle(Self.muted)
                                    .padding(.leading, 12).fixedSize(horizontal: false, vertical: true)
                            }
                        }
                    }
                }
                Text("高球教練・每日練習報告").font(.system(size: 10)).foregroundStyle(Self.muted)
                    .padding(.top, 2).padding(.bottom, 16)
            }
            .padding(.horizontal, 20)
            .padding(.top, 14)
        }
        .foregroundStyle(Color(hex: 0x141A2A))
        .background(Self.bg)
    }

    private var hero: some View {
        let parts = DailyReport.dayParts(report.day)
        return VStack(alignment: .leading, spacing: 8) {
            Text("每日練習報告").font(.system(size: 11, weight: .bold)).foregroundStyle(Theme.gold)
            HStack(alignment: .firstTextBaseline, spacing: 9) {
                Text(parts.big).font(.system(size: 44, weight: .bold)).monospacedDigit().foregroundStyle(.white)
                Text(parts.sub).font(.system(size: 12)).foregroundStyle(Self.heroSub)
            }
            HStack(spacing: 6) {
                stat("模擬器", report.simSessions, "場")
                stat("球數", report.simShots, "球")
                stat("影片", report.videoCount, "支")
            }
        }
        .padding(.horizontal, 20)
        .padding(.top, 24)
        .padding(.bottom, 26)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.brand)
    }

    private func stat(_ label: String, _ value: Int, _ unit: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(label).font(.system(size: 10)).foregroundStyle(Self.heroSub)
            HStack(alignment: .firstTextBaseline, spacing: 3) {
                Text("\(value)").font(.system(size: 22, weight: .bold)).foregroundStyle(.white)
                Text(unit).font(.system(size: 10)).foregroundStyle(Self.heroSub)
            }
        }
        .padding(10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 8).fill(.white.opacity(0.09)))
    }

    private func card<Content: View>(_ color: Color = .white, @ViewBuilder _ content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 6) { content() }
            .padding(15)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: 11).fill(color))
    }

    private struct Metric: Identifiable {
        var label: String
        var value: String
        var unit: String?
        var id: String { label }
    }

    private func metrics(_ c: DailyReport.ClubDay) -> [Metric] {
        var out: [Metric] = []
        if let v = c.sim?.carry { out.append(Metric(label: "Carry", value: String(format: "%.0f", v), unit: "碼")) }
        if let v = c.sim?.clubSpeed { out.append(Metric(label: "桿頭速度", value: String(format: "%.1f", v), unit: "mph")) }
        if let v = c.sim?.smash { out.append(Metric(label: "擊球效率", value: String(format: "%.2f", v))) }
        if let v = c.sim?.carrySpread { out.append(Metric(label: "遠近落差", value: String(format: "%.0f", v), unit: "碼")) }
        if let t = c.video?.tempo { out.append(Metric(label: "節奏", value: String(format: "%.1f:1", t.ratio))) }
        if c.sim?.carry == nil, let e = c.video?.estimatedCarry {
            out.append(Metric(label: "估計 Carry", value: String(format: "%.0f–%.0f", e.lo, e.hi), unit: "碼"))
        }
        return Array(out.prefix(4))
    }

    private func club(_ c: DailyReport.ClubDay) -> some View {
        let counts = [c.sim.map { "模擬器 \($0.shots) 球" }, c.video.map { "影片 \($0.count) 支" }].compactMap { $0 }.joined(separator: "・")
        let compare = DailyReport.compareItems(c)
        return card {
            HStack(alignment: .firstTextBaseline) {
                Text(c.name).font(.system(size: 16, weight: .bold))
                Spacer()
                Text(counts).font(.system(size: 9.5)).foregroundStyle(Self.muted)
            }
            let ms = metrics(c)
            if !ms.isEmpty {
                HStack(spacing: 5) {
                    ForEach(ms) { m in
                        VStack(alignment: .leading, spacing: 2) {
                            Text(m.label).font(.system(size: 9)).foregroundStyle(Self.muted)
                            HStack(alignment: .firstTextBaseline, spacing: 2) {
                                Text(m.value).font(.system(size: 17, weight: .bold)).foregroundStyle(Theme.brand)
                                    .minimumScaleFactor(0.7).lineLimit(1)
                                if let u = m.unit { Text(u).font(.system(size: 9)).foregroundStyle(Self.muted) }
                            }
                        }
                        .padding(8)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(RoundedRectangle(cornerRadius: 7).fill(Theme.brandBackground))
                    }
                }
            }
            if let p = c.previous, !compare.isEmpty {
                let items = compare.map { "\($0.label) \($0.text)\($0.better == true ? " ▲" : $0.better == false ? " ▼" : "")" }
                Text("比上次（\(DailyReport.shortDay(p.day))）  " + items.joined(separator: "　"))
                    .font(.system(size: 10.5)).foregroundStyle(Self.muted).fixedSize(horizontal: false, vertical: true)
            }
            if let flight = c.sim?.ballFlight {
                Text("球路：\(flight)").font(.system(size: 10.5)).foregroundStyle(Self.muted)
            }
            if let top = c.coach.first {
                VStack(alignment: .leading, spacing: 3) {
                    Text(top.title).font(.system(size: 12, weight: .bold)).fixedSize(horizontal: false, vertical: true)
                    if let drill = top.drill.first {
                        Text("練習：\(drill)").font(.system(size: 10.5)).lineSpacing(2).fixedSize(horizontal: false, vertical: true)
                    }
                }
                .padding(10)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(RoundedRectangle(cornerRadius: 7).fill(
                    top.severity == .high || top.severity == .medium ? Theme.amberBackground : Theme.brandBackground))
            }
        }
    }
}
