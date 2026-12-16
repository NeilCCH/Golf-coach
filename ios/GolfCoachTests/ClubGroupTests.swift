import XCTest
@testable import GolfCoach

final class ClubGroupTests: XCTestCase {
    func testGroupsInBagOrderAndKeepsItemOrder() {
        let items = ["7 號鐵#a", "1 號木#b", "混血桿#c", "7 號鐵#d", "3 號木#e"]
        let groups = ShotSetup.groupedByClub(items) { String($0.split(separator: "#")[0]) }
        XCTAssertEqual(groups.map(\.club), ["1 號木", "3 號木", "7 號鐵", "混血桿"])
        XCTAssertEqual(groups[2].items, ["7 號鐵#a", "7 號鐵#d"])
    }
}
