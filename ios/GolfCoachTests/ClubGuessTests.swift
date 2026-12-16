import XCTest
@testable import GolfCoach

final class ClubGuessTests: XCTestCase {
    private func shot(_ club: String, stance: Double? = nil, reach: Double? = nil, angle: CameraAngle = .faceOn) -> ShotRecord {
        var m = SwingMetrics()
        m.addressStance = stance
        m.addressReach = reach
        m.analyzerVersion = SwingAnalyzer.version
        var s = ShotRecord(videoFileName: "x.mov", source: .camera,
                           setup: ShotSetup(club: club, handedness: .right, cameraAngle: angle, goal: ""))
        s.metrics = m
        return s
    }

    private lazy var history: [ShotRecord] = [
        shot("1 號木", stance: 1.25), shot("1 號木", stance: 1.3), shot("3 號木", stance: 1.2),
        shot("7 號鐵", stance: 0.95), shot("8 號鐵", stance: 1.0), shot("P 桿", stance: 0.9),
    ]

    func testKinds() {
        XCTAssertEqual(ClubGuess.kind("1 號木"), .wood)
        XCTAssertEqual(ClubGuess.kind("4 號小雞腿"), .hybrid)
        XCTAssertEqual(ClubGuess.kind("混血桿"), .hybrid)
        XCTAssertEqual(ClubGuess.kind("7 號鐵"), .iron)
        XCTAssertEqual(ClubGuess.kind("S 桿"), .iron)
    }

    func testLearnsFromOwnVideos() {
        XCTAssertEqual(ClubGuess.guess(shot("7 號鐵", stance: 1.27), videos: history)?.kind, .wood)
        XCTAssertEqual(ClubGuess.guess(shot("1 號木", stance: 0.93), videos: history)?.kind, .iron)
        XCTAssertNil(ClubGuess.guess(shot("7 號鐵", stance: 1.1), videos: history))
    }

    func testOnlyFlagsMismatch() {
        XCTAssertNil(ClubGuess.mismatch(shot("1 號木", stance: 1.27), videos: history))
        XCTAssertEqual(ClubGuess.mismatch(shot("7 號鐵", stance: 1.27), videos: history)?.kind, .wood)
        var confirmed = shot("7 號鐵", stance: 1.27)
        confirmed.clubChecked = true
        XCTAssertNil(ClubGuess.mismatch(confirmed, videos: history))
        XCTAssertNil(ClubGuess.mismatch(shot("4 號小雞腿", stance: 1.27), videos: history))
    }

    func testGenericOnlyWhenClear() {
        XCTAssertEqual(ClubGuess.guess(shot("7 號鐵", stance: 1.4), videos: [])?.personal, false)
        XCTAssertNil(ClubGuess.guess(shot("7 號鐵", stance: 1.1), videos: []))
        XCTAssertNil(ClubGuess.guess(shot("7 號鐵", reach: 0.8, angle: .downTheLine), videos: []))
    }

    func testFindsClubOnSimulatorScreen() {
        XCTAssertEqual(SimOCRParser.findClub(["Club", "Driver"]), "1 號木")
        XCTAssertEqual(SimOCRParser.findClub(["3", "Wood"]), "3 號木")
        XCTAssertEqual(SimOCRParser.findClub(["7i"]), "7 號鐵")
        XCTAssertEqual(SimOCRParser.findClub(["4", "Hybrid"]), "4 號小雞腿")
        XCTAssertEqual(SimOCRParser.findClub(["PW"]), "P 桿")
        XCTAssertEqual(SimOCRParser.findClub(["Sand", "Wedge"]), "S 桿")
        XCTAssertNil(SimOCRParser.findClub(["Ball", "Standard", "50R"]))
    }
}
