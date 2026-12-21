import Foundation

/// 自動剪球：在一段長影片裡找出每一次完整揮桿。邏輯與網頁版 web/src/analysis/swingSplit.ts 相同。
/// 用「雙手相對身體的高度」判斷：準備時雙手靜止在低處 → 舉到肩膀以上 → 很快回到低處（擊球）。
/// 收桿時雙手也會舉高，但前面沒有靜止的準備姿勢，不會被當成另一次揮桿。試揮由球友切之前取消勾選。
enum SwingSplit {
    /// 每秒取樣幾格（真實時間）
    static let samplesPerSecond: Double = 8
    /// 影片長度超過這麼多秒（真實時間）就建議自動剪球
    static let suggestSeconds: Double = 10
    /// 每一球的片段：擊球前、後各留幾秒（真實秒）
    static let clipBefore: Double = 3
    static let clipAfter: Double = 2

    private static let low = 0.15
    private static let high = 0.65
    private static let restSeconds = 0.3
    private static let maxBackswing = 2.5
    private static let maxDownswing = 0.7
    private static let minGap = 3.0
    private static let minConfidence = 0.3

    struct Candidate: Equatable, Identifiable {
        /// 以下都是影片秒數
        var address: Double
        var top: Double
        var impact: Double
        var start: Double
        var end: Double
        var id: Double { impact }
    }

    /// 雙手相對身體的高度：0＝骨盆，1＝頸部；看不到身體時是 nil
    static func handHeight(_ frame: PoseFrame) -> Double? {
        guard let neck = frame.joints[.neck], neck.confidence >= minConfidence,
              let root = frame.joints[.root], root.confidence >= minConfidence else { return nil }
        var wrists: [JointPoint] = []
        for name in [JointName.leftWrist, JointName.rightWrist] {
            if let w = frame.joints[name], w.confidence >= minConfidence || w.y >= 0.97 { wrists.append(w) }
        }
        let torso = neck.y - root.y
        guard !wrists.isEmpty, torso > 0.02 else { return nil }
        let y = wrists.map(\.y).reduce(0, +) / Double(wrists.count)
        return (y - root.y) / torso
    }

    /// - Parameter timeScale: 真實秒數 = 影片秒數 × timeScale（4 倍慢動作檔是 0.25）
    static func find(_ frames: [PoseFrame], duration: Double, timeScale: Double = 1) -> [Candidate] {
        let scale = timeScale > 0 ? timeScale : 1
        func video(_ real: Double) -> Double { real / scale }

        var times: [Double] = []
        var y: [Double] = []
        var last: Double?
        for f in frames {
            var h = handHeight(f)
            if h == nil {
                guard let l = last else { continue }
                // 手已經舉過肩膀附近又突然消失：多半是舉出畫面上緣，當作在高處
                h = l >= 0.5 ? max(l, high + 0.1) : l
            }
            guard let value = h else { continue }
            times.append(f.time)
            y.append(value)
            last = value
        }
        let n = y.count
        guard n >= 5 else { return [] }

        var found: [Candidate] = []
        var i = 0
        while i < n {
            if y[i] < high {
                i += 1
                continue
            }
            let riseAt = i
            var peakEnd = i
            while peakEnd + 1 < n && y[peakEnd + 1] >= high { peakEnd += 1 }
            var top = riseAt
            for k in riseAt...peakEnd where y[k] > y[top] { top = k }

            // 準備姿勢：沿著上桿往回走，直到雙手不再往下，而且要在低處
            var address = riseAt - 1
            while address > 0 && y[address] - y[address - 1] > 0.03 { address -= 1 }
            if address >= 0 && y[address] >= low { address = -1 }
            // 擊球：高處之後第一次回到低處
            var impact = -1
            if peakEnd + 1 < n {
                for k in (peakEnd + 1)..<n where y[k] < low {
                    impact = k
                    break
                }
            }
            let next = max(peakEnd + 1, i + 1)
            if address < 0 || impact < 0 {
                i = next
                continue
            }
            let backswing = (times[top] - times[address]) * scale
            let downswing = (times[impact] - times[peakEnd]) * scale
            let restFrom = times[address] - video(restSeconds)
            var restOk = times[0] <= restFrom + 1e-6
            var lo = Double.infinity
            var hi = -Double.infinity
            var k = address
            while k >= 0 && times[k] >= restFrom - 1e-6 {
                lo = min(lo, y[k])
                hi = max(hi, y[k])
                k -= 1
            }
            restOk = restOk && hi < low && hi - lo < 0.2
            if restOk && backswing <= maxBackswing && downswing <= maxDownswing {
                if let prev = found.last, (times[impact] - prev.impact) * scale < minGap {
                    // 太近，當作同一次
                } else {
                    found.append(Candidate(address: times[address], top: times[top], impact: times[impact], start: 0, end: 0))
                }
                // 收桿那段一起跳過
                var j = impact
                while j < n && (times[j] - times[impact]) * scale < minGap { j += 1 }
                i = j
                continue
            }
            i = next
        }

        // 每一球的片段：擊球前 3 秒到後 2 秒；和前後一球重疊時從兩次擊球的中間切開
        for k in found.indices {
            let s = found[k]
            var start = max(0, s.impact - video(clipBefore))
            var end = min(duration, s.impact + video(clipAfter))
            if k > 0 { start = max(start, (found[k - 1].impact + s.impact) / 2) }
            if k + 1 < found.count { end = min(end, (s.impact + found[k + 1].impact) / 2) }
            start = min(start, max(0, s.address - video(0.5)))
            if k > 0 { start = max(start, (found[k - 1].impact + s.impact) / 2) }
            found[k].start = (start * 1000).rounded() / 1000
            found[k].end = (end * 1000).rounded() / 1000
        }
        return found
    }
}
