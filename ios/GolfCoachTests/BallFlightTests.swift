import XCTest
@testable import GolfCoach

/// 逐球判斷球路：與網頁版 simDiagnose.test.ts 的「ball flight is judged shot by shot」相同案例
final class BallFlightTests: XCTestCase {
    private let directionIds: Set<String> = ["out-to-in", "open-face", "in-to-out", "closed-face"]

    private func session(_ shots: [[SimField: Double]], _ handedness: Handedness = .right, excludedLast: Bool = false) -> SimSession {
        var s = SimSession(club: "1 號木", handedness: handedness)
        var list: [SimShot] = []
        for v in shots { list.append(SimShot(values: v)) }
        if excludedLast, !list.isEmpty { list[list.count - 1].excluded = true }
        s.shots = list
        return s
    }

    private func hasDirectionDiagnosis(_ a: SimAnalysis) -> Bool {
        a.diagnoses.contains { directionIds.contains($0.id) }
    }

    func testFieldsFromDifferentShotsAreNotCombined() {
        let a = SimDiagnose.analyze(session([[.launchH: -6], [.spinAxis: 8]]))
        XCTAssertEqual(a.flight.classified, 0)
        XCTAssertEqual(a.flight.total, 2)
        XCTAssertTrue(a.flight.note.contains("可判斷 0 球"))
        XCTAssertNil(a.ballFlight)
        XCTAssertFalse(hasDirectionDiagnosis(a))
    }

    func testOppositeShotsAreNotAveragedIntoStraight() {
        let a = SimDiagnose.analyze(session([[.launchH: -6, .spinAxis: 8], [.launchH: 6, .spinAxis: -8]]))
        XCTAssertEqual(a.flight.counts, [FlightSummary.Count(name: "Pull Fade", n: 1), FlightSummary.Count(name: "Push Draw", n: 1)])
        XCTAssertEqual(a.ballFlight, "Pull Fade／Push Draw 並列")
        XCTAssertFalse(a.flight.note.contains("Straight"))
        XCTAssertFalse(hasDirectionDiagnosis(a))
        let c = a.diagnoses.first { $0.id == "consistency" }
        XCTAssertEqual(c?.title, "球路左右不一，擊球一致性不足")
        XCTAssertTrue(c?.evidence.first?.contains("Pull Fade 1 球、Push Draw 1 球") ?? false)
    }

    func testDenominatorCountsOnlyEligibleShots() {
        let a = SimDiagnose.analyze(session([
            [.launchH: -5, .spinAxis: 6],
            [.launchH: -4, .spinAxis: 7],
            [.launchH: -3],
            [.launchH: 5, .spinAxis: -6],
            [.launchH: -5, .spinAxis: 6],
        ], excludedLast: true))
        XCTAssertEqual(a.flight.total, 4)
        XCTAssertEqual(a.flight.classified, 3)
        XCTAssertTrue(a.flight.note.contains("1 球缺出球方向或旋轉軸"))
        XCTAssertEqual(a.ballFlight, "Pull Fade")
        let d = a.diagnoses.first { $0.id == "out-to-in" }
        XCTAssertEqual(d?.evidence.first, "可判斷球路的 3 球中有 2 球是這個球路")
        XCTAssertEqual(a.averages[.launchH] ?? 0, -1.75, accuracy: 0.001)
    }

    func testSingleShotIsAFirstLook() {
        let a = SimDiagnose.analyze(session([[.launchH: 5, .spinAxis: 12]]))
        XCTAssertEqual(a.ballFlight, "Push Slice")
        let d = a.diagnoses.first { $0.id == "open-face" }
        XCTAssertEqual(d?.severity, .medium)
        XCTAssertTrue(d?.evidence.first?.contains("僅供參考") ?? false)
    }

    func testLeftAndRightHandedMirror() {
        let right = SimDiagnose.analyze(session([[.launchH: -6, .spinAxis: 8], [.launchH: -5, .spinAxis: 7]]))
        let left = SimDiagnose.analyze(session([[.launchH: 6, .spinAxis: -8], [.launchH: 5, .spinAxis: -7]], .left))
        guard let r = right.diagnoses.first(where: { $0.id == "out-to-in" }),
              let l = left.diagnoses.first(where: { $0.id == "out-to-in" }) else { return XCTFail("缺少 out-to-in 診斷") }
        XCTAssertEqual(right.ballFlight, "Pull Fade")
        XCTAssertEqual(left.ballFlight, "Pull Fade")
        XCTAssertTrue(r.title.contains("起球偏左、往右曲"))
        XCTAssertTrue(l.title.contains("起球偏右、往左曲"))
        XCTAssertEqual(r.advice[0], "站姿微關（後腳往後退半步），讓肩膀和腳尖線對齊目標右側")
        XCTAssertEqual(l.advice[0], "站姿微關（後腳往後退半步），讓肩膀和腳尖線對齊目標左側")
        XCTAssertTrue(r.advice[1].contains("一點鐘"))
        XCTAssertTrue(l.advice[1].contains("十一點鐘"))
    }

    func testReportAndCoachShareOneFlightResult() {
        let s = session([[.launchH: -6, .spinAxis: 8], [.launchH: 6, .spinAxis: -8], [.launchH: 1]])
        let a = SimDiagnose.analyze(s)
        XCTAssertTrue(SimReport.markdown(s, a).contains("**球路分布**：\(a.flight.note)"))
        let ctx = SimCoach.context(s, a, background: PlayerBackground(profile: [], insights: []))
        XCTAssertTrue(ctx.contains("球路分布：\(a.flight.note)"))
        XCTAssertTrue(ctx.contains("球路判定（逐球分類）：Pull Fade／Push Draw 並列"))
    }
}
