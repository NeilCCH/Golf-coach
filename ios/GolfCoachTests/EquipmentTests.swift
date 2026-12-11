import XCTest
@testable import GolfCoach

final class EquipmentTests: XCTestCase {
    private var driver: BagClub {
        var c = BagClub(club: "1 號木")
        c.brand = "TaylorMade"
        c.model = "Qi4D"
        c.version = "標準版"
        c.shaftWeight = 40
        c.flex = "X"
        c.kickPoint = "中"
        c.adjustable = Adjustability(weights: [.back, .front], sleeveLoft: true, sleeveLie: false)
        return c
    }

    func testWoodAndIronTypes() {
        XCTAssertTrue(["1 號木", "3 號木", "混血桿"].allSatisfy(BagClub.isWoodType))
        XCTAssertFalse(["7 號鐵", "P 桿", "S 桿"].contains(where: BagClub.isWoodType))
    }

    func testHeadAndShaftLines() {
        XCTAssertEqual(driver.headName, "TaylorMade Qi4D 標準版")
        XCTAssertEqual(driver.shaftLine, "40 克，X 硬度，中轉折")
        let lines = driver.coachLines.joined(separator: "\n")
        XCTAssertTrue(lines.contains("配重可移往後方、前方"))
        XCTAssertTrue(lines.contains("套筒可調 Loft"))
    }

    func testIronIgnoresKickPoint() {
        var iron = BagClub(club: "7 號鐵")
        iron.shaftWeight = 95
        iron.flex = "S"
        iron.kickPoint = "高"
        XCTAssertEqual(iron.shaftLine, "95 克，S 硬度")
    }

    func testCoachContextIncludesEquipment() {
        let metrics = SwingMetrics()
        let text = CoachPrompt.context(setup: ShotSetup(), metrics: metrics, playbackSpeed: .realTime, frameCount: 0, equipment: driver)
        XCTAssertTrue(text.contains("【球具】"))
        XCTAssertTrue(text.contains("桿頭：TaylorMade Qi4D 標準版"))
    }

    func testNormalizeSpecsFiltersBadValues() throws {
        let input: [String: Any] = [
            "model": "TaylorMade Qi4D", "year": "2026", "lofts": ["9°", "10.5°"],
            "sleeve": "±2°", "sleeveLoft": true, "sleeveLie": true,
            "weightSystem": "前後配重", "weights": ["back", "front", "sideways", "back"],
            "stockShafts": [], "otherSpecs": [], "character": "", "caveats": [], "confidence": "weird",
            "sources": [["title": "TM", "url": "https://www.taylormadegolf.com/"], ["title": "bad", "url": "javascript:alert(1)"]],
        ]
        let specs = try ClubSpecLookup.normalize(input)
        XCTAssertEqual(specs.weights, [.back, .front])
        XCTAssertEqual(specs.sources.map(\.url), ["https://www.taylormadegolf.com/"])
        XCTAssertEqual(specs.confidence, "medium")
        XCTAssertEqual(specs.adjustability, Adjustability(weights: [.back, .front], sleeveLoft: true, sleeveLie: true))
    }

    func testNormalizeFallsBackToSearchResults() throws {
        let specs = try ClubSpecLookup.normalize(["model": "X", "sources": []],
                                                 searched: [.init(title: "Review", url: "https://example.com/r")])
        XCTAssertEqual(specs.sources.map(\.url), ["https://example.com/r"])
        XCTAssertThrowsError(try ClubSpecLookup.normalize(["model": ""]))
    }

    func testRequestUsesWebSearchAndStrictTool() {
        let body = ClubSpecLookup(apiKey: "k").requestBody(messages: [], container: "c1")
        let tools = body["tools"] as? [[String: Any]] ?? []
        XCTAssertEqual(tools.first?["type"] as? String, "web_search_20260318")
        XCTAssertEqual(tools.last?["strict"] as? Bool, true)
        XCTAssertEqual(body["container"] as? String, "c1")
        XCTAssertEqual((body["tool_choice"] as? [String: String])?["type"], "auto")
        XCTAssertTrue(JSONSerialization.isValidJSONObject(body))
    }
}
