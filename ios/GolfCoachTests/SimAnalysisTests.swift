import XCTest
@testable import GolfCoach

final class SimAnalysisTests: XCTestCase {
    private func shot(_ v: [SimField: Double]) -> SimShot { SimShot(values: v) }

    /// 使用者實測的兩球一號木數據（右手、100 mph），與網頁版測試相同
    private func driverSession(equipment: BagClub? = nil) -> SimSession {
        var s = SimSession(club: "1 號木", handedness: .right)
        s.tempo = Tempo(backswing: 0.93, downswing: 0.33)
        s.equipment = equipment
        s.shots = [
            shot([.clubSpeed: 100, .ballSpeed: 141.1, .smash: 1.41, .aoa: 0.6, .launchV: 9.5, .spinLoft: 10.2, .spin: 3264, .height: 62.9,
                  .flightTime: 5.7, .launchH: -4.8, .spinAxis: 7.3, .carry: 222.3, .roll: 11.4, .total: 233.7, .lateral: -7]),
            shot([.clubSpeed: 100, .ballSpeed: 137.9, .smash: 1.38, .aoa: 2.2, .launchV: 7.9, .spinLoft: 6.1, .spin: 3196, .height: 47.5,
                  .flightTime: 5.2, .launchH: -8, .spinAxis: 5, .carry: 208.1, .roll: 15, .total: 223.1, .lateral: -22.2]),
        ]
        return s
    }

    func testIdealRangesMatchWeb() {
        XCTAssertEqual(SimRanges.ideal(.ballSpeed, club: "1 號木", clubSpeed: 100)?.text, "145 – 150 mph")
        XCTAssertEqual(SimRanges.ideal(.launchV, club: "1 號木", clubSpeed: 100)?.text, "12.0 – 14.0°")
        XCTAssertEqual(SimRanges.ideal(.spin, club: "1 號木", clubSpeed: 100)?.text, "2000 – 2400 rpm")
        XCTAssertEqual(SimRanges.ideal(.carry, club: "1 號木", clubSpeed: 100)?.text, "235 – 245 碼")
        XCTAssertEqual(SimRanges.ideal(.height, club: "1 號木", clubSpeed: 100)?.text, "75 – 95 ft")
        XCTAssertEqual(SimRanges.ideal(.smash, club: "7 號鐵", clubSpeed: 85)?.min, 1.33)
        XCTAssertNil(SimRanges.ideal(.spin, club: "7 號鐵", clubSpeed: 85))
        XCTAssertEqual(SimRanges.status(3264, SimRanges.ideal(.spin, club: "1 號木", clubSpeed: 100)), .high)
    }

    func testFormat() {
        XCTAssertEqual(SimField.launchH.format(-4.8), "4.8° L")
        XCTAssertEqual(SimField.lateral.format(22.2), "22.2 碼 R")
        XCTAssertEqual(SimField.smash.format(1.4), "1.40")
        XCTAssertEqual(SimField.spin.format(3264), "3264 rpm")
    }

    func testDiagnosesReferenceData() {
        var driver = BagClub(club: "1 號木")
        driver.shaftWeight = 40
        driver.adjustable = Adjustability(weights: [.back, .front], sleeveLoft: true, sleeveLie: false)
        let a = SimDiagnose.analyze(driverSession(equipment: driver))
        let ids = a.diagnoses.map(\.id)
        XCTAssertTrue(ids.contains("low-strike"))
        XCTAssertTrue(ids.contains("out-to-in"))
        XCTAssertFalse(ids.contains("tempo"))
        XCTAssertEqual(a.ballFlight, "Pull Fade")
        XCTAssertEqual(a.diagnoses.first?.severity, .high)
        // 這支桿沒有跟部配重：避免建議只提套筒加大桿面角度，且合併成一則
        let avoid = a.equipment.filter { $0.kind == .avoid }
        XCTAssertEqual(avoid.count, 1)
        XCTAssertFalse(avoid[0].text.contains("跟部"))
        XCTAssertTrue(avoid[0].text.contains("套筒加大桿面角度"))
        XCTAssertTrue(a.equipment.contains { $0.kind == .later && $0.text.contains("50 克") })
    }

    func testLeftHandedMirrors() {
        XCTAssertEqual(SimDiagnose.classifyBallFlight(launchH: 4, spinAxis: -6, handedness: .left), "Pull Fade")
        XCTAssertEqual(SimDiagnose.classifyBallFlight(launchH: 0.5, spinAxis: 12, handedness: .right), "Slice")
    }

    func testDerivedAndExcluded() {
        var s = SimSession(club: "7 號鐵", handedness: .right)
        s.shots = [shot([.ballSpeed: 120, .clubSpeed: 85, .carry: 160, .roll: 5])]
        var excluded = shot([.carry: 50])
        excluded.excluded = true
        s.shots.append(excluded)
        XCTAssertEqual(s.activeShots.count, 1)
        XCTAssertEqual(s.activeShots[0][.smash], 1.41)
        XCTAssertEqual(s.activeShots[0][.total], 165)
    }

    func testCodableRoundTrip() throws {
        let s = driverSession()
        let data = try JSONEncoder().encode([s])
        let back = try JSONDecoder().decode([SimSession].self, from: data)
        XCTAssertEqual(back.first, s)
    }

    func testReportAndContext() {
        let session = driverSession()
        let a = SimDiagnose.analyze(session)
        let report = SimReport.markdown(session, a, profile: ["平均桿數：90–100"])
        XCTAssertTrue(report.contains("| **出球方向 Launch H** | 4.8° L | 8.0° L | 6.4° L |"))
        XCTAssertTrue(report.contains("**球友自述**"))
        let bg = PlayerBackground(profile: ["自認常見失誤：右曲"], insights: ["1 號木：2 球"])
        let context = SimCoach.context(session, a, background: bg)
        XCTAssertTrue(context.contains("【球友自述】\n自認常見失誤：右曲"))
        XCTAssertTrue(context.contains("球路判定（逐球分類）：Pull Fade"))
        XCTAssertTrue(JSONSerialization.isValidJSONObject(SimCoach.readSchema))
        XCTAssertTrue(JSONSerialization.isValidJSONObject(SimCoach.coachSchema))
    }

    func testParsePhotoShots() throws {
        let json = #"{"shots":[{"clubSpeed":100,"launchH":-4.8,"spin":null,"shotType":"Pull Fade"}],"unit_notes":"mph"}"#
        let result = try SimCoach.parseShots(Data(json.utf8))
        XCTAssertEqual(result.shots.first?[.clubSpeed], 100)
        XCTAssertEqual(result.shots.first?[.launchH], -4.8)
        XCTAssertNil(result.shots.first?[.spin])
        XCTAssertEqual(result.shots.first?.shotType, "Pull Fade")
        XCTAssertEqual(result.notes, "mph")
    }

    func testInsightsComparisons() {
        var profile = PlayerProfile()
        profile.misses = [.slice]
        profile.driverCarry = "240–260 碼"
        profile.updatedAt = Date()
        var session = SimSession(club: "1 號木", handedness: .right)
        session.shots = (0..<6).map { i in
            shot([.clubSpeed: 100, .launchV: 8.5 + Double(i) * 0.2, .launchH: -(4.5 + Double(i) * 0.6), .spinAxis: 5 + Double(i) * 0.4, .carry: 210 + Double(i) * 2])
        }
        let ins = Insights.compute(sessions: [session], videos: [], profile: profile)
        XCTAssertEqual(ins.totalShots, 6)
        XCTAssertEqual(ins.clubs.first?.dominantFlight?.name, "Pull Fade")
        let text = ins.comparisons.joined(separator: "\n")
        XCTAssertTrue(text.contains("你沒有選「起球偏左（拉）」"))
        XCTAssertTrue(text.contains("Pull Fade"))
        XCTAssertTrue(text.contains("比預估短"))
        XCTAssertEqual(Insights.parseCarryRange("180 碼以下")?.1, 180)
        XCTAssertTrue(profile.lines.contains { $0.hasPrefix("自認常見失誤") })
    }
}
