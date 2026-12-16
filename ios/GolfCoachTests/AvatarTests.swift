import UIKit
import XCTest
@testable import GolfCoach

final class AvatarTests: XCTestCase {
    func testCropsToSmallSquare() throws {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let wide = UIGraphicsImageRenderer(size: CGSize(width: 800, height: 400), format: format).image { ctx in
            UIColor.red.setFill()
            ctx.fill(CGRect(x: 0, y: 0, width: 800, height: 400))
        }
        let data = try XCTUnwrap(Avatar.make(from: try XCTUnwrap(wide.pngData())))
        let out = try XCTUnwrap(UIImage(data: data))
        XCTAssertEqual(out.size.width * out.scale, Avatar.size, accuracy: 1)
        XCTAssertEqual(out.size.height * out.scale, Avatar.size, accuracy: 1)
    }

    func testRejectsNonImageData() {
        XCTAssertNil(Avatar.make(from: Data("not an image".utf8)))
    }
}
