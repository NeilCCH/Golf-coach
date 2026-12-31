import XCTest
@testable import GolfCoach

/// 自動找球：和網頁版用同樣的合成畫面測
final class BallFinderTests: XCTestCase {
    private let W = 240, H = 426

    private func scene(ball: Bool, shoeX: Double) -> GrayFrame {
        var data = [UInt8](repeating: 0, count: W * H)
        for y in 0..<H {
            for x in 0..<W {
                var v: UInt8 = Double(y) < Double(H) * 0.5 ? 200 : 110 // 天空、地面
                if Double(x) > Double(W) * 0.25 && Double(x) < Double(W) * 0.33 && Double(y) > Double(H) * 0.35 && Double(y) < Double(H) * 0.82 { v = 30 } // 褲管
                let sdx = (Double(x) - shoeX * Double(W)) / 1.8, sdy = Double(y) - Double(H) * 0.84
                if (sdx * sdx + sdy * sdy).squareRoot() < 12 { v = 225 } // 白鞋
                let bdx = Double(x) - Double(W) * 0.72, bdy = Double(y) - Double(H) * 0.87
                if ball && (bdx * bdx + bdy * bdy).squareRoot() < 4 { v = 215 } // 球
                if x % 37 == 0 && Double(y) > Double(H) * 0.9 { v = 160 } // 地上的亮紋
                data[y * W + x] = v
            }
        }
        return GrayFrame(width: W, height: H, data: data)
    }

    func testFindsBallNotShoes() throws {
        let g = try XCTUnwrap(BallFinder.find(address: scene(ball: true, shoeX: 0.3), before: scene(ball: true, shoeX: 0.3),
                                              after: scene(ball: false, shoeX: 0.36)))
        XCTAssertEqual(g.x, 0.72, accuracy: 0.03)
        XCTAssertEqual(g.y, 0.87, accuracy: 0.03)
    }

    func testGivesUpWhenNothingDisappears() {
        let s = scene(ball: true, shoeX: 0.3)
        XCTAssertNil(BallFinder.find(address: s, before: s, after: s))
        XCTAssertNil(BallFinder.find(address: scene(ball: false, shoeX: 0.3), before: scene(ball: false, shoeX: 0.3),
                                     after: scene(ball: false, shoeX: 0.36)))
    }

    func testFrameTimes() throws {
        var shot = ShotRecord(videoFileName: "a.mov", source: .library, setup: ShotSetup())
        XCTAssertNil(BallFinder.frameTimes(shot: shot, duration: 9))
        var m = SwingMetrics()
        m.phases.address = 5.8
        m.phases.impact = 6.9
        shot.metrics = m
        let t = try XCTUnwrap(BallFinder.frameTimes(shot: shot, duration: 9.8))
        XCTAssertEqual(t[0], 5.8, accuracy: 1e-9)
        XCTAssertEqual(t[1], 6.8, accuracy: 1e-9)
        XCTAssertEqual(t[2], 7.2, accuracy: 1e-9)
        shot.playbackSpeed = .slow4x
        XCTAssertEqual(try XCTUnwrap(BallFinder.frameTimes(shot: shot, duration: 20))[2], 8.1, accuracy: 1e-9)
    }
}
