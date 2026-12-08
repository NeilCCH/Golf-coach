import CoreGraphics
import XCTest
@testable import GolfCoach

final class FramingEvaluatorTests: XCTestCase {
    private func p(_ x: Double, _ y: Double, _ c: Double = 0.9) -> ScreenPoint { ScreenPoint(x: x, y: y, confidence: c) }

    /// 鼻子在 noseY、腳踝在 ankleY、髖部在 hipX 的人
    private func person(_ noseY: Double, _ ankleY: Double, hipX: Double = 0.5) -> FramingInput {
        let hipY = (noseY + ankleY) / 2
        return FramingInput(
            nose: p(hipX, noseY),
            leftHip: p(hipX - 0.03, hipY), rightHip: p(hipX + 0.03, hipY),
            leftAnkle: p(hipX - 0.05, ankleY), rightAnkle: p(hipX + 0.05, ankleY))
    }

    func testGoodPosition() {
        let r = FramingEvaluator.evaluate(person(0.33, 0.76))
        XCTAssertEqual(r.status, .good)
        XCTAssertGreaterThan(r.score, 0.85)
    }

    func testNoPerson() {
        XCTAssertEqual(FramingEvaluator.evaluate(FramingInput()).status, .noPerson)
        var faint = person(0.33, 0.76)
        faint.nose = p(0.5, 0.33, 0.1)
        XCTAssertEqual(FramingEvaluator.evaluate(faint).status, .noPerson)
    }

    func testFeetOut() {
        var input = person(0.3, 0.95)
        input.leftAnkle = nil
        input.rightAnkle = nil
        XCTAssertEqual(FramingEvaluator.evaluate(input).status, .feetOut)
    }

    func testDistance() {
        XCTAssertEqual(FramingEvaluator.evaluate(person(0.15, 0.88)).status, .tooClose)
        XCTAssertEqual(FramingEvaluator.evaluate(person(0.6, 0.85)).status, .tooFar)
    }

    func testSideways() {
        XCTAssertEqual(FramingEvaluator.evaluate(person(0.33, 0.76, hipX: 0.75)).status, .moveLeft)
        XCTAssertEqual(FramingEvaluator.evaluate(person(0.33, 0.76, hipX: 0.25)).status, .moveRight)
        XCTAssertEqual(FramingEvaluator.evaluate(person(0.33, 0.76, hipX: 0.32), targetX: 0.32).status, .good)
    }

    func testVertical() {
        XCTAssertEqual(FramingEvaluator.evaluate(person(0.15, 0.6)).status, .tooHigh)
        XCTAssertEqual(FramingEvaluator.evaluate(person(0.45, 0.88)).status, .tooLow)
    }

    func testExpectedHipX() {
        let phone = CGSize(width: 390, height: 844)
        let right = FrameGuide.expectedHipX(angle: .downTheLine, leftHanded: false, screen: phone)
        let left = FrameGuide.expectedHipX(angle: .downTheLine, leftHanded: true, screen: phone)
        XCTAssertLessThan(right, 0.45)
        XCTAssertGreaterThan(left, 0.55)
        XCTAssertEqual(right + left, 1, accuracy: 1e-9)
        XCTAssertLessThan(abs(FrameGuide.expectedHipX(angle: .faceOn, leftHanded: false, screen: phone) - 0.5), 0.05)
    }

    func testVideoToScreenCover() {
        let center = FramingEvaluator.videoToScreen(CGPoint(x: 0.5, y: 0.5), video: CGSize(width: 1920, height: 1080), screen: CGSize(width: 390, height: 844))
        XCTAssertEqual(center.x, 0.5, accuracy: 1e-9)
        let edge = FramingEvaluator.videoToScreen(CGPoint(x: 0, y: 0.5), video: CGSize(width: 1920, height: 1080), screen: CGSize(width: 390, height: 844))
        XCTAssertLessThan(edge.x, 0)
    }
}
