import XCTest
@testable import GolfCoach

final class SignToggleTests: XCTestCase {
    func testFlipsLeadingMinus() {
        XCTAssertEqual(SimShotEditor.flipSign("4.2"), "-4.2")
        XCTAssertEqual(SimShotEditor.flipSign("-4.2"), "4.2")
        XCTAssertEqual(SimShotEditor.flipSign(""), "-")
        XCTAssertTrue(SimField.aoa.signed)
        XCTAssertFalse(SimField.lateral.signed)
    }
}
