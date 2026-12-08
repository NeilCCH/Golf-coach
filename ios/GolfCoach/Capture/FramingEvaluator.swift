import CoreGraphics
import Foundation

/// 取景建議框的幾何與判斷，數字與網頁版（web/src/capture/framing.ts）相同。
/// 座標以「螢幕上看到的畫面」為準，0–1，原點左上、y 向下。
enum FrameGuide {
    /// 揮桿空間：上桿頂點與收桿都要在這個範圍內
    static let swingZone = (top: 0.13, bottom: 0.8, left: 0.08, right: 0.92)
    /// 人形剪影的頭頂與腳底
    static let silhouette = (top: 0.33, bottom: 0.77)
    /// 腳底應該踩的地面線（留在錄影鍵上方，腳才不會被按鈕擋住）
    static let groundLine = 0.76

    /// 剪影的座標系（viewBox）與髖部位置
    static func viewBox(for angle: CameraAngle) -> (x: Double, width: Double, height: Double, hipX: Double) {
        switch angle {
        case .downTheLine: return (8, 124, 200, 34)
        case .faceOn: return (0, 120, 200, 58)
        }
    }

    /// 剪影髖部在螢幕上的水平位置（0–1）。後方機位時人站在球的一側，不在畫面正中間。
    static func expectedHipX(angle: CameraAngle, leftHanded: Bool, screen: CGSize) -> Double {
        guard screen.width > 0, screen.height > 0 else { return 0.5 }
        let box = viewBox(for: angle)
        let boxHeight = (silhouette.bottom - silhouette.top) * screen.height
        let scale = min(boxHeight / box.height, screen.width / box.width)
        let offset = (box.hipX - (box.x + box.width / 2)) * scale / screen.width
        return 0.5 + (leftHanded ? -offset : offset)
    }
}

struct ScreenPoint: Equatable {
    var x: Double
    var y: Double
    var confidence: Double
}

struct FramingInput {
    var nose: ScreenPoint?
    var leftHip: ScreenPoint?
    var rightHip: ScreenPoint?
    var leftAnkle: ScreenPoint?
    var rightAnkle: ScreenPoint?
}

enum FramingStatus: Equatable {
    case noPerson, feetOut, tooClose, tooFar, moveLeft, moveRight, tooHigh, tooLow, good

    var message: String {
        switch self {
        case .noPerson: return "看不到人，請站進框內"
        case .feetOut: return "腳沒有入鏡，手機往後退一點"
        case .tooClose: return "太近了，手機往後退 1–2 步"
        case .tooFar: return "太遠了，手機往前靠近一點"
        case .moveLeft: return "人往畫面左邊移一點"
        case .moveRight: return "人往畫面右邊移一點"
        case .tooHigh: return "人在畫面太上面，手機往下壓低一點"
        case .tooLow: return "腳太靠近畫面底部，手機往上抬一點"
        case .good: return "位置完美，可以開始錄影"
        }
    }
}

struct FramingResult: Equatable {
    var status: FramingStatus
    /// 0–1，越接近理想位置越高
    var score: Double
    var message: String { status.message }
}

enum FramingEvaluator {
    static let sizeRange = 0.3...0.56
    static let feetRange = 0.66...0.84
    static let centerTolerance = 0.13
    static let minConfidence = 0.5

    /// 依照偵測到的關節，判斷人在畫面中的位置是否適合拍揮桿。
    static func evaluate(_ input: FramingInput, targetX: Double = 0.5) -> FramingResult {
        func result(_ status: FramingStatus, _ score: Double) -> FramingResult {
            FramingResult(status: status, score: max(0, min(1, score)))
        }
        guard let nose = seen(input.nose), let hips = average(input.leftHip, input.rightHip) else {
            return result(.noPerson, 0)
        }
        guard let ankles = average(input.leftAnkle, input.rightAnkle), ankles.y <= 1 else {
            return result(.feetOut, 0.15)
        }

        let size = ankles.y - nose.y
        if size > sizeRange.upperBound { return result(.tooClose, 0.3) }
        if size < sizeRange.lowerBound { return result(.tooFar, 0.3) }

        let offset = hips.x - targetX
        if offset > centerTolerance { return result(.moveLeft, 0.55) }
        if offset < -centerTolerance { return result(.moveRight, 0.55) }

        if ankles.y < feetRange.lowerBound { return result(.tooHigh, 0.65) }
        if ankles.y > feetRange.upperBound { return result(.tooLow, 0.65) }

        let ideal = (sizeRange.lowerBound + sizeRange.upperBound) / 2
        let sizeError = abs(size - ideal) / (sizeRange.upperBound - ideal)
        let centerError = abs(offset) / centerTolerance
        let feetError = abs(ankles.y - FrameGuide.groundLine) / (feetRange.upperBound - feetRange.lowerBound)
        return result(.good, 1 - 0.15 * ((sizeError + centerError + feetError) / 3))
    }

    /// 影片以填滿（aspect fill）顯示時，把影片座標（0–1，原點左上）換成螢幕座標（0–1）。
    static func videoToScreen(_ point: CGPoint, video: CGSize, screen: CGSize) -> CGPoint {
        let scale = max(screen.width / video.width, screen.height / video.height)
        let shown = CGSize(width: video.width * scale, height: video.height * scale)
        return CGPoint(
            x: (point.x * shown.width - (shown.width - screen.width) / 2) / screen.width,
            y: (point.y * shown.height - (shown.height - screen.height) / 2) / screen.height
        )
    }

    private static func seen(_ p: ScreenPoint?) -> ScreenPoint? {
        guard let p, p.confidence >= minConfidence, p.x.isFinite, p.y.isFinite else { return nil }
        return p
    }

    private static func average(_ a: ScreenPoint?, _ b: ScreenPoint?) -> ScreenPoint? {
        let ok = [seen(a), seen(b)].compactMap { $0 }
        guard !ok.isEmpty else { return nil }
        return ScreenPoint(
            x: ok.map(\.x).reduce(0, +) / Double(ok.count),
            y: ok.map(\.y).reduce(0, +) / Double(ok.count),
            confidence: ok.map(\.confidence).min() ?? 0
        )
    }
}
