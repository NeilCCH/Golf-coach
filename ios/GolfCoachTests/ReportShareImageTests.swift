import XCTest
@testable import GolfCoach

/// 報告分享圖片：寬 1080 像素、內容越多越高
@MainActor
final class ReportShareImageTests: XCTestCase {
    private func report(clubs: Int) -> DailyReport {
        var r = DailyReport(day: Date(), videoCount: 1, simSessions: 1, simShots: 8, clubs: [])
        r.summary = ["今天練了 \(clubs) 支桿。"]
        r.focus = DailyReport.Focus(club: "1 號木", title: "打點偏低", how: "Tee 插高一點")
        r.clubs = (0..<clubs).map { i in
            var sim = DailyReport.SimPart(sessions: 1, shots: 8, issues: [])
            sim.carry = 200 - Double(i) * 10
            sim.clubSpeed = 100
            sim.smash = 1.41
            return DailyReport.ClubDay(club: "\(i + 1) 號鐵", name: "\(i + 1) 號鐵桿", sim: sim, history: DailyReport.Distance(shots: 8))
        }
        r.menu = [DailyReport.MenuStep(title: "暖身", detail: "挖起桿七成力", balls: "10 球")]
        return r
    }

    func testImageIsFullWidthAndGrowsWithContent() throws {
        let one = try XCTUnwrap(ReportShareImage.make(report(clubs: 1)))
        let three = try XCTUnwrap(ReportShareImage.make(report(clubs: 3)))
        XCTAssertEqual(one.size.width * one.scale, 1080, accuracy: 2)
        XCTAssertGreaterThan(three.size.height, one.size.height)
    }
}
