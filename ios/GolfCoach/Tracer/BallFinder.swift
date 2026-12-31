import AVFoundation
import CoreGraphics
import Foundation

/// 灰階畫面：每個像素的亮度 0～255，一列接一列
struct GrayFrame {
    let width: Int
    let height: Int
    let data: [UInt8]
}

/// 自動找球：比對三格畫面（和網頁版同一套規則）。
/// 球是一顆小而圓的亮點，準備時和擊球前都在同一個位置，四周是比較暗的地面；
/// 擊球後那個位置變回地面的顏色。鞋子、褲管、地上的亮紋都會被這些條件排除。
enum BallFinder {
    /// 分析用的畫面寬度（像素）
    static let findWidth = 480
    private static let bright: UInt8 = 140

    struct Guess: Equatable {
        var x: Double
        var y: Double
        var score: Double
    }

    static func find(address: GrayFrame, before: GrayFrame, after: GrayFrame, top: Double = 0.4) -> Guess? {
        let W = address.width, H = address.height
        guard W > 0, H > 0, address.data.count == W * H, before.data.count == W * H, after.data.count == W * H else { return nil }
        let A = address.data, F = after.data
        var lo = [UInt8](repeating: 0, count: W * H)
        for i in 0..<lo.count { lo[i] = min(A[i], before.data[i]) }

        var seen = [Bool](repeating: false, count: W * H)
        var stack: [Int] = []
        var best: Guess?
        let minD = Double(W) * 0.008, maxD = Double(W) * 0.05
        let maxArea = Int((maxD * maxD).rounded(.up)) + 1
        for y in Int(Double(H) * top)..<H {
            for x in 0..<W {
                let start = y * W + x
                if lo[start] < bright || seen[start] { continue }
                var pts: [Int] = []
                var tooBig = false
                stack.append(start)
                seen[start] = true
                while let j = stack.popLast() {
                    if pts.count <= maxArea { pts.append(j) } else { tooBig = true }
                    let jx = j % W, jy = j / W
                    for (n, ok) in [(j - 1, jx > 0), (j + 1, jx < W - 1), (j - W, jy > 0), (j + W, jy < H - 1)]
                    where ok && !seen[n] && lo[n] >= bright {
                        seen[n] = true
                        stack.append(n)
                    }
                }
                if tooBig { continue }
                var minX = W, maxX = 0, minY = H, maxY = 0
                var sx = 0.0, sy = 0.0, inner = 0.0, afterSum = 0.0
                for p in pts {
                    let px = p % W, py = p / W
                    minX = min(minX, px); maxX = max(maxX, px)
                    minY = min(minY, py); maxY = max(maxY, py)
                    sx += Double(px); sy += Double(py)
                    inner += Double(lo[p]); afterSum += Double(F[p])
                }
                let bw = Double(maxX - minX + 1), bh = Double(maxY - minY + 1), area = Double(pts.count)
                let d = max(bw, bh), fill = area / (bw * bh)
                if d < minD || d > maxD || bw / bh < 0.6 || bw / bh > 1.7 || fill < 0.5 { continue }
                let cx = sx / area, cy = sy / area, r = d / 2
                var ring: [Double] = []
                for yy in (Int((cy - 2.2 * r).rounded(.down)) - 1)...(Int((cy + 2.2 * r).rounded(.up)) + 1) {
                    for xx in (Int((cx - 2.2 * r).rounded(.down)) - 1)...(Int((cx + 2.2 * r).rounded(.up)) + 1) {
                        guard xx >= 0, yy >= 0, xx < W, yy < H else { continue }
                        let dist = ((Double(xx) - cx) * (Double(xx) - cx) + (Double(yy) - cy) * (Double(yy) - cy)).squareRoot()
                        if dist > r * 1.3 && dist <= r * 2.2 { ring.append(Double(A[yy * W + xx])) }
                    }
                }
                guard !ring.isEmpty else { continue }
                inner /= area
                let ringMean = ring.reduce(0, +) / Double(ring.count)
                ring.sort()
                let ringHigh = ring[Int(Double(ring.count) * 0.9)]
                let contrast = inner - ringMean          // 亮球在暗地面上
                let isolated = inner - ringHigh          // 旁邊沒有連著其他亮的東西
                let back = abs(afterSum / area - ringMean) // 擊球後變回地面
                if contrast < 30 || isolated < 5 || back > 25 { continue }
                let score = contrast * fill * (1 - back / 25)
                if best == nil || score > best!.score {
                    best = Guess(x: (cx + 0.5) / Double(W), y: (cy + 0.5) / Double(H), score: score)
                }
            }
        }
        return best
    }

    /// 找球要用的三個時間（影片秒數）：準備、擊球前、擊球後；沒有擊球時間就不找
    static func frameTimes(shot: ShotRecord, duration: Double) -> [Double]? {
        guard let impact = shot.metrics?.phases.impact else { return nil }
        let scale = shot.playbackSpeed.timeScale > 0 ? shot.playbackSpeed.timeScale : 1
        let video = { (real: Double) in real / scale }
        let address = shot.metrics?.phases.address ?? max(0, impact - video(1))
        let before = max(0, impact - video(0.1))
        let after = min(max(0, duration - 0.02), impact + video(0.3))
        guard after > impact else { return nil }
        return [min(address, before), before, after]
    }

    /// 從影片自動找球；找不到（或還沒分析出擊球時間）回傳 nil
    static func locate(shot: ShotRecord, videoURL: URL) async -> TracerPoint? {
        let asset = AVURLAsset(url: videoURL)
        guard let duration = try? await asset.load(.duration).seconds,
              let times = frameTimes(shot: shot, duration: duration) else { return nil }
        let generator = AVAssetImageGenerator(asset: asset)
        generator.appliesPreferredTrackTransform = true
        generator.requestedTimeToleranceBefore = CMTime(value: 1, timescale: 120)
        generator.requestedTimeToleranceAfter = CMTime(value: 1, timescale: 120)
        var frames: [GrayFrame] = []
        for t in times {
            guard let image = try? await generator.image(at: CMTime(seconds: t, preferredTimescale: 600)).image,
                  let gray = grayFrame(image) else { return nil }
            frames.append(gray)
        }
        guard let g = find(address: frames[0], before: frames[1], after: frames[2]) else { return nil }
        return TracerPoint(x: g.x, y: g.y)
    }

    static func grayFrame(_ image: CGImage, width: Int = findWidth) -> GrayFrame? {
        guard image.width > 0 else { return nil }
        let height = max(2, Int((Double(image.height) / Double(image.width) * Double(width)).rounded()))
        var data = [UInt8](repeating: 0, count: width * height)
        let ok = data.withUnsafeMutableBytes { buf -> Bool in
            guard let ctx = CGContext(data: buf.baseAddress, width: width, height: height, bitsPerComponent: 8,
                                      bytesPerRow: width, space: CGColorSpaceCreateDeviceGray(),
                                      bitmapInfo: CGImageAlphaInfo.none.rawValue) else { return false }
            ctx.interpolationQuality = .medium
            ctx.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
            return true
        }
        return ok ? GrayFrame(width: width, height: height, data: data) : nil
    }
}
