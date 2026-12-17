import XCTest
@testable import GolfCoach

/// 重新拍照讀取：草稿只用新讀到的數字，與網頁版 photoDraft.test.ts 相同案例
final class PhotoDraftTests: XCTestCase {
    func testMissingFieldsStayBlank() {
        let original = SimLink(sessionID: UUID(), simShotID: UUID(), values: [.ballSpeed: 150, .spin: 2400])
        var read = SimShot()
        read[.ballSpeed] = 142
        read[.carry] = 210
        let draft = SimLink.photoDraft(read)
        XCTAssertEqual(draft[.ballSpeed], 142)
        XCTAssertEqual(draft[.carry], 210)
        XCTAssertNil(draft[.spin])
        // 原本的對應沒有被改動
        XCTAssertEqual(original.values[.spin], 2400)
    }

    func testDraftDropsExcludedFlagAndNonFiniteValues() {
        var read = SimShot()
        read.excluded = true
        read[.ballSpeed] = 142
        read[.carry] = .nan
        let draft = SimLink.photoDraft(read)
        XCTAssertFalse(draft.excluded)
        XCTAssertEqual(draft.values, [.ballSpeed: 142])
        XCTAssertNotEqual(draft.id, read.id)
    }

    func testSavedLinkHasNoOldSession() {
        var read = SimShot()
        read[.ballSpeed] = 142
        let draft = SimLink.photoDraft(read)
        // SpeedCard 儲存時的做法
        let saved = SimLink(values: draft.values, shotType: draft.shotType)
        XCTAssertNil(saved.sessionID)
        XCTAssertNil(saved.simShotID)
        XCTAssertNil(saved.values[.spin])
    }
}
