import CoreGraphics
import Foundation

/// 球路疊圖：從擊球點畫出球飛出去的線。邏輯與網頁版 web/src/tracer/tracer.ts 相同。
/// 畫面座標都用 0～1 的比例，x 往右、y 往下（和畫在影片上的方向一致）。
/// 後方拍攝（沿目標線）：畫面左右就是目標的左右，右手、左手打者都一樣。
/// 正面拍攝：球往打者的目標方向橫向飛出，看不出左右曲，只畫高度。
struct TracerPoint: Codable, Equatable {
    var x: Double
    var y: Double
}

struct BallTracer: Codable, Equatable {
    enum Curve: String, Codable, CaseIterable, Identifiable {
        case straight, left, right
        var id: String { rawValue }
        var label: String {
            switch self {
            case .straight: return "直"
            case .left: return "左曲"
            case .right: return "右曲"
            }
        }
    }

    enum Height: String, Codable, CaseIterable, Identifiable {
        case high, mid, low
        var id: String { rawValue }
        var label: String {
            switch self {
            case .high: return "高"
            case .mid: return "中"
            case .low: return "低"
            }
        }
    }

    /// 擊球那一格球的位置
    var ball: TracerPoint
    /// 球友拖拉的落點；沒有就依球路自動算
    var land: TracerPoint?
    var curve: Curve = .straight
    var height: Height = .mid
    /// 有模擬器數據時用實測的出球方向、旋轉軸、最高點來畫
    var useSim: Bool?
}

enum TracerMath {
    /// 擊球後花幾秒（真實時間）把線畫完
    static let traceSeconds = 1.5
    private static let bendAmount = 0.18

    private static func clamp(_ v: Double, _ lo: Double, _ hi: Double) -> Double { min(hi, max(lo, v)) }

    private static func apex(_ h: BallTracer.Height) -> Double {
        switch h {
        case .low: return 0.4
        case .mid: return 0.52
        case .high: return 0.64
        }
    }

    /// 模擬器那一球有沒有可以畫球路的數據
    static func simHasFlight(_ sim: SimLink?) -> Bool {
        guard let v = sim?.values else { return false }
        return v[.launchH] != nil || v[.spinAxis] != nil || v[.height] != nil || v[.launchV] != nil
    }

    static func defaultTracer(for shot: ShotRecord) -> BallTracer {
        BallTracer(ball: TracerPoint(x: 0.5, y: 0.85), useSim: simHasFlight(shot.simLink) ? true : nil)
    }

    struct Shape: Equatable {
        /// 出球方向造成的左右偏移（畫面寬度比例，正＝右）
        var start: Double
        /// 球在空中轉彎的量（畫面寬度比例，正＝往右彎）
        var bend: Double
        /// 最高點在球上方多高（畫面高度比例）
        var apex: Double
    }

    static func shape(_ tracer: BallTracer, sim: SimLink?, club: String) -> Shape {
        var bend = tracer.curve == .left ? -bendAmount : tracer.curve == .right ? bendAmount : 0
        // 手選的左曲／右曲：先稍微往反方向出球，再越飛越彎
        var start = -bend * 0.25
        var apexValue = apex(tracer.height)
        if tracer.useSim == true, let v = sim?.values {
            start = v[.launchH].map { clamp($0 * 0.012, -0.2, 0.2) } ?? 0
            if let axis = v[.spinAxis] { bend = clamp(axis * 0.007, -0.15, 0.15) }
            if let h = v[.height], h > 0 {
                // 最高點 Height 單位是英尺：90 英尺左右算中等
                apexValue = clamp(0.52 * (h / 90), 0.3, 0.7)
            } else if let lv = v[.launchV], lv > 0 {
                apexValue = clamp(0.52 * (lv / (SimMath.isDriver(club) ? 12 : 18)), 0.3, 0.7)
            }
        }
        return Shape(start: start, bend: bend, apex: apexValue)
    }

    private struct Geometry {
        var ball: TracerPoint
        var land: TracerPoint
        var apexY: Double
        var bend: Double
        var peakAt: Double
        var sideways: Bool
    }

    private static func geometry(_ tracer: BallTracer, view: CameraAngle, handedness: Handedness, shape: Shape) -> Geometry {
        let ball = tracer.ball
        let apexBase = max(0.04, ball.y - shape.apex)
        if view == .faceOn {
            // 正面：右手打者面對鏡頭，目標在打者左手邊＝畫面右邊
            let dir: Double = handedness == .right ? 1 : -1
            let land = tracer.land ?? TracerPoint(x: clamp(ball.x + dir * 0.75, 0.03, 0.97), y: clamp(ball.y - 0.12, 0.03, 0.97))
            return Geometry(ball: ball, land: land, apexY: min(apexBase, land.y - 0.03), bend: 0, peakAt: 0.55, sideways: true)
        }
        let auto = TracerPoint(x: clamp(ball.x + shape.start + shape.bend, 0.02, 0.98), y: apexBase + (ball.y - apexBase) * 0.22)
        let land = tracer.land ?? auto
        return Geometry(ball: ball, land: land, apexY: min(apexBase, land.y - 0.03), bend: shape.bend, peakAt: 0.72, sideways: false)
    }

    private static func point(_ g: Geometry, _ t: Double) -> TracerPoint {
        // 上升時越來越慢、過了最高點越掉越快，最高點前後斜率都是 0
        let y: Double
        if t < g.peakAt {
            let u = 1 - t / g.peakAt
            y = g.ball.y + (g.apexY - g.ball.y) * (1 - u * u)
        } else {
            let u = (t - g.peakAt) / (1 - g.peakAt)
            y = g.apexY + (g.land.y - g.apexY) * u * u
        }
        let dx = g.land.x - g.ball.x
        if g.sideways { return TracerPoint(x: g.ball.x + dx * t, y: y) }
        // 左右：越飛越彎，終點剛好落在落點
        return TracerPoint(x: g.ball.x + (dx - g.bend) * t + g.bend * pow(t, 1.4), y: y)
    }

    /// 整條球路線的點
    static func points(_ tracer: BallTracer, shot: ShotRecord, count: Int = 48) -> [TracerPoint] {
        let s = shape(tracer, sim: shot.simLink, club: shot.setup.club)
        let g = geometry(tracer, view: shot.setup.cameraAngle, handedness: shot.setup.handedness, shape: s)
        return (0...count).map { point(g, Double($0) / Double(count)) }
    }

    /// 落點：球友拖拉的，或依球路自動算的
    static func landing(_ tracer: BallTracer, shot: ShotRecord) -> TracerPoint {
        let s = shape(tracer, sim: shot.simLink, club: shot.setup.club)
        return geometry(tracer, view: shot.setup.cameraAngle, handedness: shot.setup.handedness, shape: s).land
    }

    /// 影片播到這裡時球路線畫到哪（0～1）。擊球前是 0；不知道擊球時間就整條顯示。球剛飛出去時跑得快，用先快後慢的速度畫。
    static func progress(videoTime: Double, shot: ShotRecord) -> Double {
        guard let impact = shot.metrics?.phases.impact else { return 1 }
        let p = clamp((videoTime - impact) * shot.playbackSpeed.timeScale / traceSeconds, 0, 1)
        return 1 - (1 - p) * (1 - p)
    }

    /// 取整條線的前面一段
    static func partial(_ points: [TracerPoint], progress: Double) -> [TracerPoint] {
        guard progress > 0, points.count >= 2 else { return [] }
        if progress >= 1 { return points }
        let pos = progress * Double(points.count - 1)
        let k = Int(pos)
        let f = pos - Double(k)
        let a = points[k], b = points[k + 1]
        return Array(points[0...k]) + [TracerPoint(x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f)]
    }

    /// 影片在框裡實際顯示的範圍（等比例縮放會留黑邊）
    static func contentRect(box: CGSize, video: CGSize) -> CGRect {
        guard video.width > 0, video.height > 0, box.width > 0, box.height > 0 else { return CGRect(origin: .zero, size: box) }
        let scale = min(box.width / video.width, box.height / video.height)
        let w = video.width * scale, h = video.height * scale
        return CGRect(x: (box.width - w) / 2, y: (box.height - h) / 2, width: w, height: h)
    }
}
