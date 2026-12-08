import Foundation

// MARK: - 姿勢資料（不依賴 Vision，方便單元測試）

enum JointName: String, Codable, CaseIterable {
    case nose, neck, root
    case leftShoulder, rightShoulder, leftElbow, rightElbow, leftWrist, rightWrist
    case leftHip, rightHip, leftKnee, rightKnee, leftAnkle, rightAnkle
}

/// 正規化座標：x、y 介於 0–1，原點在畫面左下角，y 向上（與 Vision 相同）。
struct JointPoint: Codable, Equatable {
    var x: Double
    var y: Double
    var confidence: Double
}

struct PoseFrame: Codable, Equatable {
    /// 影片時間（秒）
    var time: Double
    var joints: [JointName: JointPoint]
}

struct PoseSequence: Codable {
    var frames: [PoseFrame]
    /// 轉正後畫面的寬 ÷ 高
    var aspectRatio: Double
}

// MARK: - 分析結果

struct SwingPhaseTimes: Codable, Equatable {
    /// 以下皆為影片時間（秒），可直接用來跳到該畫格
    var address: Double?
    var takeaway: Double?
    var top: Double?
    var impact: Double?
    var finish: Double?
}

struct SwingMetrics: Codable, Equatable {
    var phases = SwingPhaseTimes()
    /// 真實秒數（已依播放速度換算）
    var backswingSeconds: Double?
    var downswingSeconds: Double?
    var tempoRatio: Double?
    /// 軀幹（骨盆中心→頸部）相對垂直線的角度。後方機位約為前傾角，正面機位約為側傾角。
    var torsoTiltAddress: Double?
    var torsoTiltTop: Double?
    var torsoTiltImpact: Double?
    /// 準備到擊球的頭部位移，以準備姿勢的軀幹長度為單位。x 正值＝畫面右方，y 正值＝向上。
    var headShiftX: Double?
    var headShiftY: Double?
    var hipShiftX: Double?
    var hipShiftY: Double?
    var validFrameRatio: Double = 0
    var analyzedFrameCount: Int = 0
    var issues: [String] = []

    var hasSwing: Bool { phases.top != nil && phases.impact != nil }
}

// MARK: - 揮桿分析

enum SwingAnalyzer {
    static let minConfidence = 0.3

    private struct Sample {
        var time: Double
        var hands: CGPointD
        var frame: PoseFrame
    }

    /// - Parameter timeScale: 真實秒數 = 影片秒數 × timeScale
    static func analyze(_ sequence: PoseSequence, timeScale: Double = 1) -> SwingMetrics {
        var metrics = SwingMetrics()
        let ar = sequence.aspectRatio > 0 ? sequence.aspectRatio : 1
        metrics.analyzedFrameCount = sequence.frames.count

        // 1. 取出雙手位置（兩腕平均）
        var samples: [Sample] = []
        for frame in sequence.frames {
            let wrists = [frame.joints[.leftWrist], frame.joints[.rightWrist]]
                .compactMap { $0 }
                .filter { $0.confidence >= minConfidence }
            guard !wrists.isEmpty else { continue }
            let x = wrists.map(\.x).reduce(0, +) / Double(wrists.count)
            let y = wrists.map(\.y).reduce(0, +) / Double(wrists.count)
            samples.append(Sample(time: frame.time, hands: CGPointD(x: x * ar, y: y), frame: frame))
        }

        metrics.validFrameRatio = sequence.frames.isEmpty ? 0 : Double(samples.count) / Double(sequence.frames.count)
        if sequence.frames.isEmpty {
            metrics.issues.append("影片中沒有可分析的畫格。")
            return metrics
        }
        if metrics.validFrameRatio < 0.6 {
            metrics.issues.append("人體偵測不穩定（有效畫格 \(Int(metrics.validFrameRatio * 100))%）。請讓全身與球桿入鏡、光線充足、手機固定後重拍。")
        }
        guard samples.count >= 10 else {
            metrics.issues.append("可辨識的畫格太少，無法判斷揮桿階段。")
            return metrics
        }

        // 2. 平滑手部高度
        let rawY = samples.map(\.hands.y)
        let y = movingAverage(rawY, radius: 1)
        let n = y.count

        let head = min(5, n)
        let addressY = median(Array(y[0..<head]))
        let addressHands = average(samples[0..<head].map(\.hands))
        metrics.phases.address = samples[0].time

        guard let maxY = y.max() else { return metrics }
        let range = maxY - addressY
        guard range >= 0.08 else {
            metrics.issues.append("未偵測到明顯的上桿動作。請確認影片包含完整揮桿，且手部沒有被身體或球桿遮住。")
            return metrics
        }

        // 3. 找上桿頂點、擊球、收桿：手的高度 低 → 高 → 低 → 高
        let high = addressY + 0.6 * range
        guard let iUp = y.firstIndex(where: { $0 > high }) else { return metrics }
        let iDown = (iUp..<n).first(where: { y[$0] < high }) ?? n
        let top = argmax(y, iUp..<iDown)
        metrics.phases.top = samples[top].time

        // 啟動上桿：手離開準備位置超過門檻
        let moveThreshold = max(0.02, 0.08 * range)
        let takeaway = (0..<top).first(where: { distance(samples[$0].hands, addressHands) > moveThreshold }) ?? 0
        metrics.phases.takeaway = samples[takeaway].time

        if iDown < n {
            let iRise = (iDown..<n).first(where: { y[$0] > high }) ?? n
            let impact = argmin(y, iDown..<iRise)
            metrics.phases.impact = samples[impact].time
            if iRise < n {
                let finish = argmax(y, iRise..<n)
                metrics.phases.finish = samples[finish].time
            }

            let back = (samples[top].time - samples[takeaway].time) * timeScale
            let down = (samples[impact].time - samples[top].time) * timeScale
            if back > 0 { metrics.backswingSeconds = back }
            if down > 0 { metrics.downswingSeconds = down }
            if back > 0, down > 0 { metrics.tempoRatio = back / down }

            // 4. 頭部與骨盆位移（準備 → 擊球）
            let addressFrame = samples[0].frame
            let impactFrame = samples[impact].frame
            if let torso = torsoVector(addressFrame, ar: ar) {
                let length = (torso.x * torso.x + torso.y * torso.y).squareRoot()
                if length > 0.01 {
                    if let a = headPoint(addressFrame, ar: ar), let b = headPoint(impactFrame, ar: ar) {
                        metrics.headShiftX = (b.x - a.x) / length
                        metrics.headShiftY = (b.y - a.y) / length
                    }
                    if let a = point(addressFrame, .root, ar: ar), let b = point(impactFrame, .root, ar: ar) {
                        metrics.hipShiftX = (b.x - a.x) / length
                        metrics.hipShiftY = (b.y - a.y) / length
                    }
                }
            }
            metrics.torsoTiltImpact = torsoTilt(impactFrame, ar: ar)
        } else {
            metrics.issues.append("上桿頂點之後影片就結束了，找不到擊球畫格。請錄到收桿為止。")
        }

        metrics.torsoTiltAddress = torsoTilt(samples[0].frame, ar: ar)
        metrics.torsoTiltTop = torsoTilt(samples[top].frame, ar: ar)

        // 5. 出框檢查
        let topFrame = samples[top].frame
        let topWrists = [topFrame.joints[.leftWrist], topFrame.joints[.rightWrist]].compactMap { $0 }
        if topWrists.contains(where: { $0.x < 0.03 || $0.x > 0.97 || $0.y > 0.97 }) {
            metrics.issues.append("上桿頂點時手部接近畫面邊緣，可能出框。請把手機拉遠一點。")
        }
        return metrics
    }

    // MARK: 幾何

    static func torsoTilt(_ frame: PoseFrame, ar: Double) -> Double? {
        guard let v = torsoVector(frame, ar: ar), v.y > 0 else { return nil }
        return atan2(abs(v.x), v.y) * 180 / .pi
    }

    private static func torsoVector(_ frame: PoseFrame, ar: Double) -> CGPointD? {
        guard let neck = point(frame, .neck, ar: ar), let root = point(frame, .root, ar: ar) else { return nil }
        return CGPointD(x: neck.x - root.x, y: neck.y - root.y)
    }

    private static func headPoint(_ frame: PoseFrame, ar: Double) -> CGPointD? {
        point(frame, .nose, ar: ar) ?? point(frame, .neck, ar: ar)
    }

    private static func point(_ frame: PoseFrame, _ joint: JointName, ar: Double) -> CGPointD? {
        guard let j = frame.joints[joint], j.confidence >= minConfidence else { return nil }
        return CGPointD(x: j.x * ar, y: j.y)
    }

    // MARK: 數值工具

    static func movingAverage(_ values: [Double], radius: Int) -> [Double] {
        guard radius > 0, values.count > 2 else { return values }
        return values.indices.map { i in
            let lo = max(0, i - radius), hi = min(values.count - 1, i + radius)
            let slice = values[lo...hi]
            return slice.reduce(0, +) / Double(slice.count)
        }
    }

    static func median(_ values: [Double]) -> Double {
        let s = values.sorted()
        guard !s.isEmpty else { return 0 }
        return s.count % 2 == 1 ? s[s.count / 2] : (s[s.count / 2 - 1] + s[s.count / 2]) / 2
    }

    private static func average(_ points: [CGPointD]) -> CGPointD {
        let c = Double(max(points.count, 1))
        return CGPointD(x: points.map(\.x).reduce(0, +) / c, y: points.map(\.y).reduce(0, +) / c)
    }

    private static func distance(_ a: CGPointD, _ b: CGPointD) -> Double {
        ((a.x - b.x) * (a.x - b.x) + (a.y - b.y) * (a.y - b.y)).squareRoot()
    }

    private static func argmax(_ v: [Double], _ r: Range<Int>) -> Int {
        r.max(by: { v[$0] < v[$1] }) ?? r.lowerBound
    }

    private static func argmin(_ v: [Double], _ r: Range<Int>) -> Int {
        r.min(by: { v[$0] < v[$1] }) ?? r.lowerBound
    }
}

struct CGPointD: Equatable {
    var x: Double
    var y: Double
}
