import SwiftUI

/// 拍攝取景建議框：揮桿空間四角框、擊球準備姿勢的人形外框、球位與目標方向。
/// 站對位置時變成金色。外觀與網頁版相同。
struct FramingGuideView: View {
    let angle: CameraAngle
    let handedness: Handedness
    let framing: FramingResult?
    let isRecording: Bool

    private var isGood: Bool { framing?.status == .good && !isRecording }
    private var edgeColor: Color { isGood ? Theme.gold : .white.opacity(0.92) }

    var body: some View {
        GeometryReader { geo in
            let w = geo.size.width, h = geo.size.height
            ZStack(alignment: .topLeading) {
                brackets(w: w, h: h)
                    .stroke(edgeColor, style: StrokeStyle(lineWidth: 3, lineCap: .round, lineJoin: .round))

                SilhouetteCanvas(angle: angle, mirrored: handedness == .left, edge: edgeColor)
                    .frame(width: w, height: h * (FrameGuide.silhouette.bottom - FrameGuide.silhouette.top))
                    .offset(y: h * FrameGuide.silhouette.top)
                    .opacity(isRecording ? 0.3 : 1)
                    .shadow(color: .black.opacity(0.6), radius: 1)
            }
            .animation(.easeOut(duration: 0.25), value: framing)
        }
    }

    private func brackets(w: Double, h: Double) -> Path {
        let z = FrameGuide.swingZone
        let ax = 0.09 * w, ay = 0.05 * h
        let l = z.left * w, r = z.right * w, t = z.top * h, b = z.bottom * h
        var p = Path()
        p.move(to: CGPoint(x: l, y: t + ay)); p.addLine(to: CGPoint(x: l, y: t)); p.addLine(to: CGPoint(x: l + ax, y: t))
        p.move(to: CGPoint(x: r - ax, y: t)); p.addLine(to: CGPoint(x: r, y: t)); p.addLine(to: CGPoint(x: r, y: t + ay))
        p.move(to: CGPoint(x: r, y: b - ay)); p.addLine(to: CGPoint(x: r, y: b)); p.addLine(to: CGPoint(x: r - ax, y: b))
        p.move(to: CGPoint(x: l + ax, y: b)); p.addLine(to: CGPoint(x: l, y: b)); p.addLine(to: CGPoint(x: l, y: b - ay))
        return p
    }
}

/// 取景提示：目前站位的建議與接近程度
struct FramingStatusView: View {
    let framing: FramingResult?
    let aiAvailable: Bool
    let isRecording: Bool

    private var isGood: Bool { framing?.status == .good && !isRecording }
    private var edgeColor: Color { isGood ? Theme.gold : .white.opacity(0.92) }

    private var statusText: String {
        if isRecording { return "錄影中・揮完收桿再按停止" }
        if let framing { return framing.message }
        return aiAvailable ? "AI 取景準備中…先對著人形框站好" : "站進人形框・全身與球桿都在框內"
    }

    var body: some View {
        VStack(spacing: 8) {
            HStack(spacing: 8) {
                Circle()
                    .fill(isRecording ? Color.red : (isGood ? Theme.gold : Color.red))
                    .frame(width: 10, height: 10)
                    .shadow(color: isGood ? Theme.gold : .clear, radius: 4)
                Text(statusText).font(.subheadline.weight(.semibold))
            }
            .foregroundStyle(.white)
            .padding(.horizontal, 14).padding(.vertical, 7)
            .background(.black.opacity(0.62), in: Capsule())
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(.updatesFrequently)

            if let framing, !isRecording {
                ZStack(alignment: .leading) {
                    Capsule().fill(.white.opacity(0.25))
                    Capsule().fill(edgeColor).frame(width: 120 * framing.score)
                }
                .frame(width: 120, height: 4)
                .accessibilityHidden(true)
            }
        }
        .animation(.easeOut(duration: 0.25), value: framing)
    }
}

/// 人形外框：先把身體各部位畫粗，再挖掉原本的形狀，只留下外輪廓。
private struct SilhouetteCanvas: View {
    let angle: CameraAngle
    let mirrored: Bool
    let edge: Color

    var body: some View {
        Canvas { ctx, size in
            let box = FrameGuide.viewBox(for: angle)
            let scale = min(size.height / box.height, size.width / box.width)
            let originX = (size.width - box.width * scale) / 2
            let originY = size.height - box.height * scale
            var transform = CGAffineTransform(translationX: originX, y: originY).scaledBy(x: scale, y: scale)
            transform = transform.translatedBy(x: -box.x, y: 0)
            if mirrored {
                transform = transform.translatedBy(x: 2 * box.x + box.width, y: 0).scaledBy(x: -1, y: 1)
            }
            let parts = BodyShape.parts(for: angle)
            let outline = 1.4 * 2

            // 半透明底色：先在圖層畫實色，整層再一起調透明度，重疊處才不會比較深
            var fillContext = ctx
            fillContext.opacity = 0.14
            fillContext.drawLayer { layer in
                for part in parts { part.draw(in: &layer, transform: transform, color: .white, extra: 0) }
            }
            ctx.drawLayer { layer in
                for part in parts { part.draw(in: &layer, transform: transform, color: edge, extra: outline) }
                layer.blendMode = .destinationOut
                for part in parts { part.draw(in: &layer, transform: transform, color: .black, extra: 0) }
            }

            // 球位圓圈與目標方向箭頭（不挖空）
            let ball = BodyShape.ball(for: angle)
            var marker = Path(ellipseIn: CGRect(x: ball.x - 11, y: ball.y - 11, width: 22, height: 22))
            if angle == .faceOn {
                marker.move(to: CGPoint(x: ball.x - 6, y: ball.y)); marker.addLine(to: CGPoint(x: ball.x + 6, y: ball.y))
                marker.move(to: CGPoint(x: ball.x + 2, y: ball.y - 4)); marker.addLine(to: CGPoint(x: ball.x + 6, y: ball.y))
                marker.addLine(to: CGPoint(x: ball.x + 2, y: ball.y + 4))
            } else {
                marker.move(to: CGPoint(x: ball.x, y: ball.y + 6)); marker.addLine(to: CGPoint(x: ball.x, y: ball.y - 6))
                marker.move(to: CGPoint(x: ball.x - 4, y: ball.y - 2)); marker.addLine(to: CGPoint(x: ball.x, y: ball.y - 6))
                marker.addLine(to: CGPoint(x: ball.x + 4, y: ball.y - 2))
            }
            ctx.stroke(marker.applying(transform), with: .color(edge),
                       style: StrokeStyle(lineWidth: 1.8 * scale, lineCap: .round, lineJoin: .round))
        }
        .accessibilityHidden(true)
    }
}

/// 擊球準備姿勢的身體部位（右手打者，座標同網頁版的 SVG viewBox）。
private enum BodyShape {
    case fill(Path)
    case line([CGPoint], width: Double)

    func draw(in ctx: inout GraphicsContext, transform: CGAffineTransform, color: Color, extra: Double) {
        let scale = transform.a.magnitude
        switch self {
        case .fill(let path):
            let p = path.applying(transform)
            ctx.fill(p, with: .color(color))
            if extra > 0 {
                ctx.stroke(p, with: .color(color), style: StrokeStyle(lineWidth: extra * scale, lineJoin: .round))
            }
        case .line(let points, let width):
            var p = Path()
            p.addLines(points)
            ctx.stroke(p.applying(transform), with: .color(color),
                       style: StrokeStyle(lineWidth: (width + extra) * scale, lineCap: .round, lineJoin: .round))
        }
    }

    static func ball(for angle: CameraAngle) -> CGPoint {
        angle == .faceOn ? CGPoint(x: 60, y: 180) : CGPoint(x: 112, y: 186)
    }

    private static func pt(_ x: Double, _ y: Double) -> CGPoint { CGPoint(x: x, y: y) }

    private static func polygon(_ points: [CGPoint]) -> Path {
        var p = Path(); p.addLines(points); p.closeSubpath(); return p
    }

    static func parts(for angle: CameraAngle) -> [BodyShape] {
        switch angle {
        case .faceOn:
            // 正面：人面向鏡頭，雙腳略寬於肩，手與球桿在兩腿之間，目標在畫面右側
            var torso = Path()
            torso.move(to: pt(36, 40))
            torso.addQuadCurve(to: pt(80, 40), control: pt(58, 31))
            torso.addLine(to: pt(76, 66))
            torso.addQuadCurve(to: pt(70, 94), control: pt(72, 82))
            torso.addLine(to: pt(46, 94))
            torso.addQuadCurve(to: pt(40, 66), control: pt(44, 82))
            torso.closeSubpath()
            return [
                .fill(Path(ellipseIn: CGRect(x: 48, y: 5, width: 20, height: 24))),
                .fill(polygon([pt(54, 26), pt(62, 26), pt(63, 34), pt(53, 34)])),
                .fill(torso),
                .line([pt(39, 42), pt(45, 76), pt(56, 108)], width: 9),
                .line([pt(77, 42), pt(71, 76), pt(60, 108)], width: 9),
                .fill(Path(ellipseIn: CGRect(x: 51.5, y: 103.5, width: 13, height: 13))),
                .fill(polygon([pt(45, 90), pt(71, 90), pt(74, 104), pt(42, 104)])),
                .line([pt(46, 100), pt(37, 146), pt(30, 186)], width: 13),
                .line([pt(70, 100), pt(80, 146), pt(86, 186)], width: 13),
                .line([pt(30, 189), pt(20, 191)], width: 8),
                .line([pt(86, 189), pt(96, 191)], width: 8),
                .line([pt(58, 112), pt(60, 168)], width: 2.6),
            ]
        case .downTheLine:
            // 後方（沿目標線）：鏡頭在打者背後，人在左、彎腰面向右邊的球
            let head = Path(ellipseIn: CGRect(x: 56, y: 16, width: 20, height: 24))
                .applying(CGAffineTransform(translationX: 66, y: 28).rotated(by: 24 * .pi / 180).translatedBy(x: -66, y: -28))
            var nose = Path()
            nose.move(to: pt(68, 36)); nose.addQuadCurve(to: pt(72, 41), control: pt(72, 38))
            nose.addLine(to: pt(70, 42)); nose.closeSubpath()
            var torso = Path()
            torso.move(to: pt(50, 44))
            torso.addQuadCurve(to: pt(70, 56), control: pt(62, 42))
            torso.addQuadCurve(to: pt(58, 98), control: pt(66, 76))
            torso.addLine(to: pt(28, 104))
            torso.addQuadCurve(to: pt(26, 90), control: pt(22, 100))
            torso.addQuadCurve(to: pt(50, 44), control: pt(36, 64))
            torso.closeSubpath()
            return [
                .fill(head),
                .fill(nose),
                .fill(polygon([pt(56, 40), pt(64, 42), pt(62, 52), pt(54, 50)])),
                .fill(torso),
                .line([pt(64, 54), pt(66, 82), pt(72, 108)], width: 11),
                .fill(Path(ellipseIn: CGRect(x: 65.5, y: 103.5, width: 13, height: 13))),
                .fill(polygon([pt(30, 98), pt(56, 96), pt(54, 110), pt(28, 112)])),
                .line([pt(36, 106), pt(50, 148), pt(44, 186)], width: 17),
                .line([pt(46, 106), pt(58, 146), pt(58, 182)], width: 13),
                .line([pt(40, 189), pt(60, 191)], width: 9),
                .line([pt(54, 184), pt(72, 186)], width: 9),
                .line([pt(70, 104), pt(102, 180)], width: 2.6),
            ]
        }
    }
}
