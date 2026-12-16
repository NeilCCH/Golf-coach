import XCTest
@testable import GolfCoach

final class ClubArtTests: XCTestCase {
    func testPicksHeadDrawing() {
        XCTAssertEqual(ClubArtKind(club: "1 號木"), .driver)
        XCTAssertEqual(ClubArtKind(club: "5 號木"), .wood)
        XCTAssertEqual(ClubArtKind(club: "4 號小雞腿"), .hybrid)
        XCTAssertEqual(ClubArtKind(club: "混血桿"), .hybrid)
        XCTAssertEqual(ClubArtKind(club: "7 號鐵"), .iron)
        XCTAssertEqual(ClubArtKind(club: "S 桿"), .wedge)
    }

    func testFullName() {
        XCTAssertEqual(ClubNames.display("1 號木"), "1 號木桿")
        XCTAssertEqual(ClubNames.display("7 號鐵"), "7 號鐵桿")
        XCTAssertEqual(ClubNames.display("P 桿"), "P 桿")
    }

    func testParsesPath() {
        let rect = SVGPath.parse("M10 20 L30 20 L30 40 Z").boundingRect
        XCTAssertEqual(rect, CGRect(x: 10, y: 20, width: 20, height: 20))
    }
}
