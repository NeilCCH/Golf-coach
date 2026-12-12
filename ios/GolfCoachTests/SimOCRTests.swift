import XCTest
@testable import GolfCoach

final class SimOCRTests: XCTestCase {
    /// 在 (x, y) 放一個字；沒給寬度就用每字元 11px
    private func w(_ text: String, _ x: Double, _ y: Double, _ width: Double? = nil, _ h: Double = 20) -> OCRWord {
        OCRWord(text: text, x0: x, y0: y, x1: x + (width ?? Double(text.count) * 11), y1: y + h)
    }

    /// 方塊排版：標籤在上、數字在下
    func testTileLayout() {
        let words = [
            w("Club", 20, 20), w("Speed", 75, 20), w("Ball", 320, 20), w("Speed", 370, 20),
            w("95.2", 30, 60, 60, 30), w("mph", 95, 66), w("136.", 330, 60, 50, 30), w("1", 382, 60, 12, 30),
            w("Carry", 20, 160), w("Launch", 320, 160), w("Direction", 400, 160),
            w("231.4", 30, 200, 70, 30), w("4.8", 330, 200, 40, 30), w("L", 375, 200, 12, 30),
        ]
        let (shot, found) = SimOCRParser.parse(words)
        XCTAssertEqual(shot[.clubSpeed], 95.2)
        XCTAssertEqual(shot[.ballSpeed], 136.1)
        XCTAssertEqual(shot[.carry], 231.4)
        XCTAssertEqual(shot[.launchH], -4.8)
        XCTAssertEqual(found, 4)
    }

    /// 清單排版：標籤在左、數字在右
    func testListLayout() {
        let words = [
            w("Spin", 20, 20), w("Rate", 70, 20), w("3,120", 300, 20, 60), w("rpm", 365, 20),
            w("Spin", 20, 60), w("Axis", 70, 60), w("R3.5°", 300, 60, 60),
            w("Smash", 20, 100), w("Factor", 90, 100), w("1.44", 300, 100, 50),
        ]
        let (shot, _) = SimOCRParser.parse(words)
        XCTAssertEqual(shot[.spin], 3120)
        XCTAssertEqual(shot[.spinAxis], 3.5)
        XCTAssertEqual(shot[.smash], 1.44)
    }

    /// 中文標籤，以及中文和數字黏在一起時的切字
    func testChineseLabels() {
        let words = [w("桿頭速度", 20, 20, 80), w("88.0", 120, 20, 50), w("飛行距離", 20, 60, 80), w("176", 120, 60, 40)]
        let (shot, _) = SimOCRParser.parse(words)
        XCTAssertEqual(shot[.clubSpeed], 88)
        XCTAssertEqual(shot[.carry], 176)
        let text = "桿頭速度95.2 mph"
        XCTAssertEqual(SimOCRParser.tokens(text).map { String(text[$0]) }, ["桿頭速度", "95.2", "mph"])
    }

    /// 超出合理範圍的數字不配對
    func testOutOfRangeIgnored() {
        let words = [w("Smash", 20, 20), w("12.0", 120, 20, 50)]
        XCTAssertNil(SimOCRParser.parse(words).shot[.smash])
    }

    /// 翻拍照片常見的誤認：L 被認成 1、漏掉小數點、標籤掉字
    func testPhotoQuirks() {
        let words = [
            w("Lateral", 20, 20), w("yds", 100, 20), w("22.21", 30, 60, 70, 30),
            w("all", 320, 20), w("Speed", 360, 20), w("mph", 430, 20), w("137.9", 330, 60, 70, 30),
            w("Club", 620, 20), w("Speed", 675, 20), w("100.0", 630, 60, 70, 30),
            w("Spin", 920, 20), w("Axis", 975, 20), w("50R", 930, 60, 50, 30),
            w("Flight", 20, 160), w("Ti", 90, 160), w("5.2", 30, 200, 40, 30),
            w("Shot", 320, 160), w("Type", 375, 160), w("Pull", 330, 200, 50, 30), w("Fade", 390, 200, 50, 30),
        ]
        let (shot, _) = SimOCRParser.parse(words)
        XCTAssertEqual(shot[.lateral], -22.2)
        XCTAssertEqual(shot[.ballSpeed], 137.9)
        XCTAssertEqual(shot[.spinAxis], 5)
        XCTAssertEqual(shot[.flightTime], 5.2)
        XCTAssertEqual(shot.shotType, "Pull Fade")
    }
}
