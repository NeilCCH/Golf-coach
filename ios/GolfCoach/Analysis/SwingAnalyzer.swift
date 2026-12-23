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
    /// 下桿雙手最高速度：準備姿勢軀幹長度／秒（真實時間）
    var handSpeed: Double?
    /// 頂點到擊球之間的取樣格數，越多手速越準
    var downswingFrames: Int?
    /// 分析方法版本；比 SwingAnalyzer.version 舊就提示重新分析
    /// 準備姿勢：兩腳踝寬÷兩肩寬（正面）、雙手離骨盆水平距離÷軀幹長（後方）；用來猜木桿或鐵桿
    var addressStance: Double?
    var addressReach: Double?
    var analyzerVersion: Int?
    var validFrameRatio: Double = 0
    var analyzedFrameCount: Int = 0
    var issues: [String] = []

    var hasSwing: Bool { phases.top != nil && phases.impact != nil }
}

// MARK: - 揮桿分析

enum SwingAnalyzer {
    /// 2＝修正手出框、起始畫格的階段判斷並加入手速；3＝起桿點更靈敏
    /// 4＝記錄準備站姿（猜球桿）、手速取第二快的一格
    static let version = 4
    /// 上桿／下桿時間判斷最後一次改變的版本；之後的版本節奏秒數相同
    static let tempoVersion = 3

    static func hasCurrentTempo(_ m: SwingMetrics) -> Bool { (m.analyzerVersion ?? 1) >= tempoVersion }
    static let minConfidence = 0.3
    /// 手腕高於這個高度（畫面上緣附近）時，即使可信度低也保留
    static let topEdge = 0.97
    /// 出框手腕的高度上限
    static let maxHandY = 1.15
    /// 手在這個高度以上突然偵測不到，視為舉出畫面上緣
    static let lostAtTop = 0.9
    /// 準備到擊球的位移超過這個軀幹長度倍數，視為偵測錯誤
    static let maxShift = 1.0
    /// 軀幹角度超過這個值（幾乎躺平），視為偵測錯誤
    static let maxTilt = 70.0
    /// 每秒移動少於畫面高度的這個比例，視為靜止
    static let stillSpeed = 0.1

    private struct Sample {
        var time: Double
        var hands: CGPointD
        var frame: PoseFrame
    }

    /// - Parameter timeScale: 真實秒數 = 影片秒數 × timeScale
    static func analyze(_ sequence: PoseSequence, timeScale: Double = 1) -> SwingMetrics {
        var metrics = SwingMetrics()
        metrics.analyzerVersion = version
        let ar = sequence.aspectRatio > 0 ? sequence.aspectRatio : 1
        let scale = timeScale > 0 ? timeScale : 1
        metrics.analyzedFrameCount = sequence.frames.count

        // 1. 雙手位置（兩腕平均）。手舉出畫面上緣時偵測會變差，但「在高處」這件事是對的：
        //    保留並壓在上限內，否則上桿頂點會被當成缺資料，階段判斷整個錯位。
        var samples: [Sample] = []
        for frame in sequence.frames {
            let wrists = [frame.joints[.leftWrist], frame.joints[.rightWrist]]
                .compactMap { $0 }
                .filter { $0.confidence >= minConfidence || $0.y >= topEdge }
            if wrists.isEmpty {
                if let last = samples.last, last.hands.y >= lostAtTop {
                    samples.append(Sample(time: frame.time,
                                          hands: CGPointD(x: last.hands.x, y: max(last.hands.y, topEdge)),
                                          frame: frame))
                }
                continue
            }
            let x = wrists.map(\.x).reduce(0, +) / Double(wrists.count)
            let y = min(maxHandY, wrists.map(\.y).reduce(0, +) / Double(wrists.count))
            samples.append(Sample(time: frame.time, hands: CGPointD(x: x * ar, y: y), frame: frame))
        }

        if sequence.frames.isEmpty {
            metrics.issues.append("影片中沒有可分析的畫格。")
            return metrics
        }
        metrics.validFrameRatio = Double(samples.count) / Double(sequence.frames.count)
        if metrics.validFrameRatio < 0.6 {
            metrics.issues.append("人體偵測不穩定（有效畫格 \(Int((metrics.validFrameRatio * 100).rounded()))%）。請讓全身與球桿入鏡、光線充足、手機固定後重拍。")
        }
        guard samples.count >= 10 else {
            metrics.issues.append("可辨識的畫格太少，無法判斷揮桿階段。")
            return metrics
        }

        // 2. 平滑手部高度：先用中位數濾掉單格誤判，再做移動平均
        let y = movingAverage(medianFilter(samples.map(\.hands.y), radius: 2), radius: 1)
        let n = y.count
        let times = samples.map(\.time)
        func videoSeconds(_ real: Double) -> Double { real / scale }
        let noSwing = "未偵測到明顯的上桿動作。請確認影片包含完整揮桿，且手部沒有被身體或球桿遮住。"

        // 先用整段低點當暫時基準，找出主要那一次揮桿（避開開頭走位、試揮）
        let baseline = percentile(y, 0.1)
        let maxY0 = y.max() ?? baseline
        guard maxY0 - baseline >= 0.08,
              let iUp0 = y.firstIndex(where: { $0 > baseline + 0.6 * (maxY0 - baseline) }) else {
            metrics.issues.append(noSwing)
            return metrics
        }

        // 3. 準備姿勢：從上桿途中往回找，雙手最後一次靜止的位置。影片開頭可能還在走位。
        // 雙手位置先用中位數濾波，起桿的細小動作才不會被雜訊蓋過
        let hxs = medianFilter(samples.map(\.hands.x), radius: 2)
        let hys = medianFilter(samples.map(\.hands.y), radius: 2)
        let hands = zip(hxs, hys).map { CGPointD(x: $0, y: $1) }
        let addressIndex = stillIndex(before: iUp0, hands: hands, times: times, scale: scale)
        let restStart = indexAtOrAfter(times, times[addressIndex] - videoSeconds(0.15))
        let addressY = median(Array(y[restStart...addressIndex]))
        let addressHands = hands[addressIndex]
        metrics.phases.address = samples[addressIndex].time

        let maxY = y[addressIndex...].max() ?? addressY
        let range = maxY - addressY
        guard range >= 0.08 else {
            metrics.issues.append(noSwing)
            return metrics
        }

        // 4. 擊球：上桿後雙手第一次回到準備高度附近（連續兩格）
        let high = addressY + 0.6 * range
        let low = addressY + 0.2 * range
        guard let iUp = (addressIndex..<n).first(where: { y[$0] > high }) else { return metrics }
        var iBack = ((iUp + 1)..<max(iUp + 1, n)).first(where: { i in y[i] <= low && (i + 1 >= n || y[i + 1] <= low) })
        // 後方拍攝時擊球的手常比準備姿勢高一些（手往前、往上），回不到 20% 以內。
        // 放寬到 40%，但必須是下桿那樣很快掉下來（從 60% 掉到 40% 不超過 0.2 秒），才不會把收桿後慢慢放下手當成擊球
        if iBack == nil {
            let relaxed = addressY + 0.4 * range
            var lastHigh = iUp
            for i in (iUp + 1)..<max(iUp + 1, n) {
                if y[i] > high {
                    lastHigh = i
                } else if y[i] <= relaxed && (times[i] - times[lastHigh]) * scale <= 0.2 {
                    iBack = i
                    break
                }
            }
        }

        // 上桿頂點：頂點附近常是一段高原（手出框時更明顯），取高原中間
        let top = plateauCenter(y, iUp..<(iBack ?? n), tolerance: 0.03 * range)
        metrics.phases.top = samples[top].time

        // 起桿：準備之後雙手開始離開準備位置的第一格（連續兩格）。門檻很小，慢慢起桿的前段也算進上桿
        let moveThreshold = max(0.01, 0.02 * range)
        var takeaway = addressIndex
        if addressIndex < top {
            for i in (addressIndex + 1)...top {
                let moved = distance(hands[i], addressHands) > moveThreshold
                let next = i + 1 > top || distance(hands[i + 1], addressHands) > moveThreshold
                if moved && next { takeaway = i - 1; break }
            }
        }
        metrics.phases.takeaway = samples[takeaway].time

        if let iBack {
            let windowEnd = indexAtOrAfter(times, times[iBack] + videoSeconds(0.12))
            let impact = argmin(y, iBack..<max(iBack + 1, min(n, windowEnd + 1)))
            metrics.phases.impact = samples[impact].time
            let finishEnd = indexAtOrAfter(times, times[impact] + videoSeconds(1.5))
            if finishEnd > impact + 1 {
                metrics.phases.finish = samples[argmax(y, (impact + 1)..<min(n, finishEnd + 1))].time
            }

            let back = (samples[top].time - samples[takeaway].time) * scale
            let down = (samples[impact].time - samples[top].time) * scale
            let plausible = back > 0.3 && back < 3 && down > 0.1 && down < 0.8 && down < back
            if plausible {
                metrics.backswingSeconds = back
                metrics.downswingSeconds = down
                metrics.tempoRatio = back / down
                if let speed = peakHandSpeed(samples, top: top, impact: impact,
                                             addressFrame: samples[addressIndex].frame, ar: ar, scale: scale) {
                    metrics.handSpeed = speed
                    metrics.downswingFrames = impact - top
                }
            } else if back > 0, down > 0 {
                let ratio = back / down
                metrics.issues.append(ratio >= 2 && ratio <= 4.5 && down >= 0.6
                    ? "算出的揮桿秒數比一般慢很多。如果這是慢動作影片，請在「影片速度」選擇放慢的倍數後重新分析。"
                    : "這支影片的上桿頂點或擊球時間點判斷不可靠，節奏秒數先不顯示。常見原因是上桿時手出框或被身體擋住，請讓全身與手部完整入鏡後重拍。")
            }

            // 5. 頭部與骨盆位移（準備 → 擊球）
            let addressFrame = samples[addressIndex].frame
            let impactFrame = samples[impact].frame
            if let torso = torsoVector(addressFrame, ar: ar) {
                let length = (torso.x * torso.x + torso.y * torso.y).squareRoot()
                if length > 0.01 {
                    if let a = headPoint(addressFrame, ar: ar), let b = headPoint(impactFrame, ar: ar),
                       distance(a, b) / length <= maxShift {
                        metrics.headShiftX = (b.x - a.x) / length
                        metrics.headShiftY = (b.y - a.y) / length
                    }
                    if let a = point(addressFrame, .root, ar: ar), let b = point(impactFrame, .root, ar: ar),
                       distance(a, b) / length <= maxShift {
                        metrics.hipShiftX = (b.x - a.x) / length
                        metrics.hipShiftY = (b.y - a.y) / length
                    }
                }
            }
            metrics.torsoTiltImpact = plausibleTilt(torsoTilt(impactFrame, ar: ar))
        } else {
            metrics.issues.append("上桿頂點之後影片就結束了，找不到擊球畫格。請錄到收桿為止。")
        }

        metrics.torsoTiltAddress = plausibleTilt(torsoTilt(samples[addressIndex].frame, ar: ar))
        let posture = addressPosture(samples[max(0, addressIndex - 4)...addressIndex].map(\.frame), ar: ar)
        metrics.addressStance = posture.stance
        metrics.addressReach = posture.reach
        metrics.torsoTiltTop = plausibleTilt(torsoTilt(samples[top].frame, ar: ar))

        // 6. 出框檢查
        let topWrists = [samples[top].frame.joints[.leftWrist], samples[top].frame.joints[.rightWrist]].compactMap { $0 }
        let nearEdge = topWrists.contains(where: { $0.x < 0.03 || $0.x > 0.97 || $0.y > topEdge })
        if samples[top].hands.y >= topEdge || nearEdge {
            metrics.issues.append("上桿頂點時手部接近或超出畫面邊緣。請把手機拉遠一點，讓舉高的手也在畫面內。")
        }
        return metrics
    }

    /// 下桿（頂點→擊球）雙手最高速度，以準備姿勢軀幹長度為單位、真實時間每秒。手機遠近不影響。
    private static func peakHandSpeed(_ samples: [Sample], top: Int, impact: Int,
                                      addressFrame: PoseFrame, ar: Double, scale: Double) -> Double? {
        guard let torso = torsoVector(addressFrame, ar: ar) else { return nil }
        let length = (torso.x * torso.x + torso.y * torso.y).squareRoot()
        guard length >= 0.01, impact - top >= 3 else { return nil }
        let lo = max(0, top - 2)
        let hi = min(samples.count - 1, impact + 2)
        let xs = medianFilter(samples[lo...hi].map(\.hands.x), radius: 1)
        let ys = medianFilter(samples[lo...hi].map(\.hands.y), radius: 1)
        var speeds: [Double] = []
        var i = top - lo + 1
        while i <= impact - lo - 1 {
            let dt = (samples[lo + i + 1].time - samples[lo + i - 1].time) * scale
            if dt > 0 {
                let dx = xs[i + 1] - xs[i - 1], dy = ys[i + 1] - ys[i - 1]
                speeds.append((dx * dx + dy * dy).squareRoot() / dt)
            }
            i += 1
        }
        // 取第二快的一格：單一格的姿勢偵測跳動常讓最高值偏大
        speeds.sort(by: >)
        let best = speeds.count >= 3 ? speeds[1] : (speeds.first ?? 0)
        return best > 0 ? best / length : nil
    }

    /// 準備姿勢的站姿：球桿越長，站得越寬、手離身體越遠。取準備前幾格的中位數。
    static func addressPosture(_ frames: [PoseFrame], ar: Double) -> (stance: Double?, reach: Double?) {
        var stances: [Double] = []
        var reaches: [Double] = []
        for f in frames {
            if let la = point(f, .leftAnkle, ar: ar), let ra = point(f, .rightAnkle, ar: ar),
               let ls = point(f, .leftShoulder, ar: ar), let rs = point(f, .rightShoulder, ar: ar), abs(ls.x - rs.x) > 0.02 {
                stances.append(abs(la.x - ra.x) / abs(ls.x - rs.x))
            }
            let wrists = [JointName.leftWrist, .rightWrist].compactMap { point(f, $0, ar: ar) }
            if let torso = torsoVector(f, ar: ar), let root = point(f, .root, ar: ar), !wrists.isEmpty {
                let len = (torso.x * torso.x + torso.y * torso.y).squareRoot()
                let wx = wrists.map(\.x).reduce(0, +) / Double(wrists.count)
                if len > 0.01 { reaches.append(abs(wx - root.x) / len) }
            }
        }
        var stance: Double?
        var reach: Double?
        if stances.count >= 2 { let v = median(stances); if v > 0.3 && v < 3 { stance = v } }
        if reaches.count >= 2 { let v = median(reaches); if v < 2 { reach = v } }
        return (stance, reach)
    }

    private static func plausibleTilt(_ deg: Double?) -> Double? {
        guard let deg, deg <= maxTilt else { return nil }
        return deg
    }

    /// 從 from 往回找雙手靜止（約 0.2 秒內幾乎沒動）的最後一格；找不到回傳 0。速度用真實時間計算。
    private static func stillIndex(before from: Int, hands: [CGPointD], times: [Double], scale: Double) -> Int {
        let half = 0.1 / scale
        var i = max(0, from)
        while i >= 0 {
            let lo = indexAtOrAfter(times, times[i] - half)
            let hi = min(hands.count - 1, indexAtOrAfter(times, times[i] + half))
            let dt = (times[hi] - times[lo]) * scale
            if hi > lo, dt > 0, distance(hands[hi], hands[lo]) / dt < stillSpeed { return i }
            i -= 1
        }
        return 0
    }

    /// 第一個時間 ≥ t 的索引；都比 t 小就回傳最後一格
    private static func indexAtOrAfter(_ times: [Double], _ t: Double) -> Int {
        times.firstIndex(where: { $0 >= t }) ?? (times.count - 1)
    }

    /// 範圍內最高點所在高原（與最高點相差 tolerance 內的連續區段）的中間
    private static func plateauCenter(_ v: [Double], _ r: Range<Int>, tolerance: Double) -> Int {
        let peak = argmax(v, r)
        var a = peak, b = peak
        while a - 1 >= r.lowerBound, v[a - 1] >= v[peak] - tolerance { a -= 1 }
        while b + 1 < r.upperBound, v[b + 1] >= v[peak] - tolerance { b += 1 }
        return Int((Double(a + b) / 2).rounded())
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

    static func medianFilter(_ values: [Double], radius: Int) -> [Double] {
        guard radius > 0, values.count > 2 else { return values }
        return values.indices.map { i in
            median(Array(values[max(0, i - radius)...min(values.count - 1, i + radius)]))
        }
    }

    private static func percentile(_ values: [Double], _ p: Double) -> Double {
        let s = values.sorted()
        guard !s.isEmpty else { return 0 }
        return s[min(s.count - 1, max(0, Int(p * Double(s.count - 1))))]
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
