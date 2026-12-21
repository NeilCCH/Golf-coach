import XCTest
@testable import GolfCoach

/// 下場記分：與網頁版 score.test.ts 相同案例
@MainActor
final class ScoringTests: XCTestCase {
    private func played(_ round: Round, _ change: (Int, inout HoleScore) -> Void) -> Round {
        var r = round
        for i in r.scores.indices { change(i, &r.scores[i]) }
        return r
    }

    func testDefaultParsAndCourseMemory() {
        let first = Scoring.newRound(course: "林口", holes: 18, startHole: 1, rounds: [], now: Date(timeIntervalSince1970: 1))
        XCTAssertEqual(first.scores.map(\.par), Scoring.defaultPars)
        XCTAssertEqual(Scoring.defaultPars.reduce(0, +), 72)

        var custom = first
        custom.scores[0].par = 5
        let again = Scoring.newRound(course: " 林口 ", holes: 18, startHole: 1, rounds: [custom], now: Date(timeIntervalSince1970: 2))
        XCTAssertEqual(again.scores[0].par, 5)
        XCTAssertEqual(again.course, "林口")

        let back = Scoring.newRound(course: "林口", holes: 9, startHole: 10, rounds: [custom], now: Date(timeIntervalSince1970: 3))
        XCTAssertEqual(back.startHole, 10)
        XCTAssertEqual(back.scores.map(\.par), Array(Scoring.defaultPars[9...]))
        XCTAssertEqual(back.holeNumber(0), 10)

        let front = Scoring.newRound(course: "新球場", holes: 9, startHole: 1, rounds: [], now: Date(timeIntervalSince1970: 4))
        XCTAssertNil(Scoring.lastPars([front], course: "新球場", holes: 18, startHole: 1))
        XCTAssertEqual(Scoring.knownCourses([custom, front]), ["新球場", "林口"])
    }

    func testScoreNamesAndGreens() {
        XCTAssertEqual(Scoring.scoreName(HoleScore(par: 4, strokes: 3)), "小鳥")
        XCTAssertEqual(Scoring.scoreName(HoleScore(par: 3, strokes: 1)), "一桿進洞")
        XCTAssertEqual(Scoring.scoreName(HoleScore(par: 4, strokes: 7)), "+3")
        XCTAssertEqual(Scoring.isGir(HoleScore(par: 4, strokes: 4, putts: 2)), true)
        XCTAssertEqual(Scoring.isGir(HoleScore(par: 4, strokes: 5, putts: 2)), false)
        XCTAssertNil(Scoring.isGir(HoleScore(par: 4, strokes: 5)))
        XCTAssertEqual(Scoring.toParText(0), "E")
        XCTAssertEqual(Scoring.toParText(-2), "-2")
    }

    func testFullRoundTotals() {
        let r = played(Scoring.newRound(course: "林口", holes: 18, startHole: 1, rounds: [])) { i, h in
            h.strokes = h.par + (i % 3 == 0 ? 1 : 0)
            h.putts = i == 4 ? 3 : 2
            if h.par >= 4 { h.fairway = i % 2 == 1 ? .hit : .left }
            if i == 7 { h.penalties = 1 }
        }
        let s = Scoring.stats(r)
        XCTAssertEqual(s.played, 18)
        XCTAssertEqual(s.strokes, 78)
        XCTAssertEqual(s.toPar, 6)
        XCTAssertEqual((s.front ?? 0) + (s.back ?? 0), 78)
        XCTAssertEqual(s.putts, 37)
        XCTAssertEqual(s.threePutts, 1)
        XCTAssertEqual(s.fairwayTotal, 14)
        XCTAssertEqual(s.penalties, 1)
        XCTAssertEqual(s.parCount + s.bogey, 18)
    }

    func testRoundInProgressCountsPlayedHolesOnly() {
        let base = Scoring.newRound(course: "林口", holes: 18, startHole: 1, rounds: [])
        let r = played(base) { i, h in if i < 3 { h.strokes = [5, 4, 4][i] } }
        let s = Scoring.stats(r)
        XCTAssertEqual(s.played, 3)
        XCTAssertEqual(s.toPar, 2)
        XCTAssertNil(s.front)
        let one = played(base) { i, h in if i == 0 { h.strokes = 5 } }
        XCTAssertTrue(Scoring.text(one).components(separatedBy: "\n")[1].contains("已打 1 洞"))
    }

    func testInsights() {
        let r = played(Scoring.newRound(course: "林口", holes: 9, startHole: 1, rounds: [])) { _, h in
            h.strokes = h.par + 2
            h.putts = 3
            if h.par >= 4 { h.fairway = .right }
        }
        let tips = Scoring.insights(Scoring.stats(r))
        XCTAssertTrue(tips.map(\.title).contains("推桿掉桿"))
        XCTAssertTrue(tips.first { $0.title == "開球上球道太少" }?.detail.contains("偏右居多") == true)
        XCTAssertLessThanOrEqual(tips.count, 3)
        let short = played(Scoring.newRound(course: "林口", holes: 9, startHole: 1, rounds: [])) { i, h in
            if i == 0 { h.strokes = 9; h.putts = 4 }
        }
        XCTAssertEqual(Scoring.insights(Scoring.stats(short)), [])
    }

    func testStoreKeepsDataWhenWriteFails() throws {
        struct DiskFull: Error {}
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("RoundStoreTests-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: dir) }

        let store = RoundStore(directory: dir)
        var r = Scoring.newRound(course: "林口", holes: 9, startHole: 1, rounds: [])
        try store.trySave(r)
        XCTAssertEqual(RoundStore(directory: dir).rounds.map(\.id), [r.id])

        store.write = { _, _ in throw DiskFull() }
        r.scores[0].strokes = 5
        XCTAssertFalse(store.save(r))
        XCTAssertNotNil(store.saveError)
        XCTAssertNil(store.rounds[0].scores[0].strokes)
    }
}
