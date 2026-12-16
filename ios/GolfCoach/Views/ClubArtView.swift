import SwiftUI

enum ClubArtKind {
    case driver, wood, hybrid, iron, wedge

    /// 這支桿要畫成哪一種桿頭
    init(club: String) {
        let lower = club.lowercased()
        if club.contains("小雞腿") || club.contains("混血") || lower.contains("hybrid") {
            self = .hybrid
        } else if club.hasPrefix("1 號木") || lower.contains("driver") {
            self = .driver
        } else if club.contains("木") || lower.contains("wood") {
            self = .wood
        } else if ["P 桿", "A 桿", "S 桿", "L 桿", "G 桿"].contains(club) || club.contains("挖起") || lower.contains("wedge") {
            self = .wedge
        } else {
            self = .iron
        }
    }
}

extension ClubArtKind {
    /// 桿身接到桿頭的位置（插圖座標）
    var hosel: CGPoint {
        switch self {
        case .driver: return CGPoint(x: 56, y: 120)
        case .wood: return CGPoint(x: 52, y: 126)
        case .hybrid: return CGPoint(x: 50, y: 130)
        case .iron: return CGPoint(x: 47, y: 128)
        case .wedge: return CGPoint(x: 46, y: 126)
        }
    }
}

enum ClubNames {
    /// 顯示用的全名：「1 號木」→「1 號木桿」、「7 號鐵」→「7 號鐵桿」
    static func display(_ club: String) -> String {
        club.hasSuffix("號木") || club.hasSuffix("號鐵") ? club + "桿" : club
    }
}

/// 去背風格的球桿插圖：握把在右上，桿頭在左下，沒有外框。和網頁版用同一組路徑（座標 120×160）。
struct ClubArtView: View {
    let club: String
    var width: CGFloat = 84

    private static let steel = Gradient(colors: [Color(hex: 0xEEF1F5), Color(hex: 0xB9C0CB), Color(hex: 0x8B94A3)])
    private static let carbon = Gradient(colors: [Color(hex: 0x4A5468), Color(hex: 0x1F2636), Color(hex: 0x0F141E)])

    var body: some View {
        let kind = ClubArtKind(club: club)
        Canvas { ctx, size in
            let k = size.width / 120
            ctx.scaleBy(x: k, y: k)
            func path(_ d: String) -> Path { SVGPath.parse(d) }
            func line(_ a: CGPoint, _ b: CGPoint) -> Path { Path { $0.move(to: a); $0.addLine(to: b) } }
            func stroke(_ p: Path, _ color: Color, _ w: CGFloat, round: Bool = true) {
                ctx.stroke(p, with: .color(color), style: StrokeStyle(lineWidth: w, lineCap: round ? .round : .butt))
            }
            let steel = GraphicsContext.Shading.linearGradient(Self.steel, startPoint: CGPoint(x: 8, y: 120), endPoint: CGPoint(x: 52, y: 156))
            let carbon = GraphicsContext.Shading.linearGradient(Self.carbon, startPoint: CGPoint(x: 8, y: 110), endPoint: CGPoint(x: 62, y: 156))

            ctx.fill(Path(ellipseIn: CGRect(x: 10, y: 150.5, width: 68, height: 7)), with: .color(.black.opacity(0.08)))
            let hosel = kind.hosel
            stroke(line(CGPoint(x: 94, y: 6), hosel), Color(hex: 0xA9B1BE), 3)
            stroke(line(CGPoint(x: 94, y: 6), CGPoint(x: 83, y: 40)), Color(hex: 0x1B2130), 7.5)
            stroke(line(CGPoint(x: 92.6, y: 10), CGPoint(x: 84.8, y: 34)), Color(hex: 0x3A4356), 1.4)

            let darkHosel = Color(hex: 0x2A3244), steelHosel = Color(hex: 0x8B94A3)
            let rim = Color(hex: 0x7B869B), edge = Color(hex: 0xAAB2C0), groove = Color(hex: 0x8D96A5)
            switch kind {
            case .driver:
                ctx.fill(path("M53 118 L60 124 L58 128 L51 123 Z"), with: .color(darkHosel))
                ctx.fill(path("M8 132 C8 114 34 108 52 118 C64 125 64 144 50 150 C34 156 10 152 8 132 Z"), with: carbon)
                stroke(path("M14 126 C20 116 40 114 52 121"), rim, 1.6)
                stroke(path("M50 150 C56 147 60 140 59 133"), edge, 1.4)
            case .wood:
                ctx.fill(path("M49 124 L56 130 L54 133 L47 128 Z"), with: .color(darkHosel))
                ctx.fill(path("M14 138 C14 124 34 120 48 127 C58 132 58 146 46 150 C32 154 14 152 14 138 Z"), with: carbon)
                stroke(path("M19 133 C25 125 39 124 48 129"), rim, 1.4)
                stroke(path("M46 150 C51 148 55 143 55 137"), edge, 1.3)
            case .hybrid:
                ctx.fill(path("M47 128 L54 133 L52 137 L45 132 Z"), with: .color(darkHosel))
                ctx.fill(path("M17 142 C18 132 34 128 47 132 C55 135 55 147 45 150 C34 153 16 152 17 142 Z"), with: carbon)
                stroke(path("M22 138 C28 132 39 131 47 134"), rim, 1.3)
                stroke(path("M45 150 C49 149 52 145 52 141"), Color(hex: 0xC9CFD8), 1.6)
            case .iron:
                ctx.fill(path("M44 124 L50 127 L49 138 L44 136 Z"), with: .color(steelHosel))
                let blade = path("M44 132 L51 136 L50 150 Q49 154 44 154 L16 153 Q9 152 9 145 L10 136 Q11 130 18 130 Z")
                ctx.fill(blade, with: steel)
                stroke(blade, Color(hex: 0x7D8696), 1)
                for y in [140.0, 144, 148] { stroke(line(CGPoint(x: 14, y: y), CGPoint(x: 45.5, y: y + 1)), groove, 0.9, round: false) }
                stroke(line(CGPoint(x: 18, y: 132), CGPoint(x: 44, y: 134)), .white.opacity(0.8), 1)
            case .wedge:
                ctx.fill(path("M43 121 L49 124 L48 136 L43 134 Z"), with: .color(steelHosel))
                let blade = path("M43 130 L50 134 L50 150 Q49 154 44 154 L17 153 Q8 152 8 143 L9 131 Q10 123 19 124 Z")
                ctx.fill(blade, with: steel)
                stroke(blade, Color(hex: 0x7D8696), 1)
                for y in [133.0, 137, 141, 145] { stroke(line(CGPoint(x: 13, y: y), CGPoint(x: 45.5, y: y + 4)), groove, 0.9, round: false) }
                stroke(line(CGPoint(x: 19, y: 126), CGPoint(x: 43, y: 132)), .white.opacity(0.8), 1)
            }
        }
        .frame(width: width, height: width * 160 / 120)
        .accessibilityHidden(true)
    }
}

extension Color {
    init(hex: UInt32) {
        self.init(red: Double((hex >> 16) & 0xFF) / 255, green: Double((hex >> 8) & 0xFF) / 255, blue: Double(hex & 0xFF) / 255)
    }
}

/// 只支援這裡用到的 SVG 路徑指令（絕對座標 M、L、C、Q、Z）
enum SVGPath {
    static func parse(_ d: String) -> Path {
        var path = Path()
        var tokens: [String] = []
        var current = ""
        for ch in d {
            if ch.isLetter {
                if !current.isEmpty { tokens.append(current); current = "" }
                tokens.append(String(ch))
            } else if ch == " " || ch == "," {
                if !current.isEmpty { tokens.append(current); current = "" }
            } else {
                current.append(ch)
            }
        }
        if !current.isEmpty { tokens.append(current) }

        var i = 0
        var command = "M"
        func next() -> CGFloat { defer { i += 1 }; return CGFloat(Double(tokens[i]) ?? 0) }
        func point() -> CGPoint { let x = next(); return CGPoint(x: x, y: next()) }
        while i < tokens.count {
            if let first = tokens[i].first, first.isLetter {
                command = tokens[i]
                i += 1
                if command == "Z" { path.closeSubpath(); continue }
            }
            switch command {
            case "M": path.move(to: point()); command = "L"
            case "L": path.addLine(to: point())
            case "C": let c1 = point(), c2 = point(); path.addCurve(to: point(), control1: c1, control2: c2)
            case "Q": let c = point(); path.addQuadCurve(to: point(), control: c)
            default: i += 1
            }
        }
        return path
    }
}
