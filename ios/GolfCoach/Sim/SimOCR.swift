import Foundation
import UIKit
import Vision

/// 一個辨識出來的字與它在圖上的位置（像素，左上角為原點、y 向下）
struct OCRWord: Equatable {
    var text: String
    var x0: Double
    var y0: Double
    var x1: Double
    var y1: Double
    /// 同一行的編號；沒有就用位置推算
    var line: Int?
}

/// 從模擬器畫面的文字辨識結果找出數據。
/// 不同品牌排版不同，所以不寫死座標：先找標籤（Club Speed、Carry…），
/// 再找標籤右邊、下面或上面最近、而且數值合理的數字。結果一定要讓使用者對照螢幕檢查。
enum SimOCRParser {
    /// 標籤別名：小寫、去掉空白與標點後比對
    static let aliases: [(SimField, [String])] = [
        (.clubSpeed, ["clubheadspeed", "clubspeed", "clubspd", "clubhead", "桿頭速度", "桿速"]),
        (.ballSpeed, ["ballspeed", "ballspd", "球速"]),
        (.smash, ["smashfactor", "smash", "efficiency", "擊球效率"]),
        (.aoa, ["angleofattack", "attackangle", "aoa", "入射角"]),
        (.spinLoft, ["spinloft", "後旋夾角"]),
        (.spinAxis, ["spinaxis", "旋轉軸"]),
        (.spin, ["totalspin", "spinrate", "backspin", "spin", "後旋", "轉速"]),
        (.dynamicLoft, ["dynamicloft", "dynloft", "動態桿面角", "動態loft"]),
        (.launchH, ["launchdirection", "horizontallaunch", "launchh", "hla", "direction", "出球方向", "水平角"]),
        (.launchV, ["verticallaunch", "launchangle", "launchv", "vla", "launch", "起飛角", "發射角"]),
        (.clubPath, ["clubpath", "swingpath", "path", "桿頭路徑", "路徑"]),
        (.faceAngle, ["faceangle", "facetotarget", "face", "桿面角", "桿面"]),
        (.height, ["peakheight", "maxheight", "apex", "height", "最高點", "高度"]),
        (.flightTime, ["flighttime", "hangtime", "飛行時間"]),
        (.carry, ["carrydistance", "carry", "飛行距離", "落點距離"]),
        (.roll, ["rolldistance", "roll", "run", "滾動"]),
        (.total, ["totaldistance", "total", "總距離"]),
        (.lateral, ["offline", "lateral", "deviation", "side", "左右偏差", "偏差"]),
    ]

    /// 每個欄位合理的數值範圍，超出的數字不會被配對
    static let range: [SimField: ClosedRange<Double>] = [
        .clubSpeed: 30...160, .ballSpeed: 30...220, .smash: 0.8...1.6, .aoa: -15...15,
        .launchV: 0...60, .launchH: -30...30, .spinLoft: 0...70, .spin: 300...15000,
        .spinAxis: -60...60, .clubPath: -20...20, .faceAngle: -20...20, .dynamicLoft: 0...70,
        .height: 1...250, .flightTime: 0.5...12, .carry: 5...400, .roll: -60...150,
        .total: 5...450, .lateral: -150...150,
    ]

    struct Box {
        var x0, y0, x1, y1: Double
        func union(_ b: Box) -> Box { Box(x0: min(x0, b.x0), y0: min(y0, b.y0), x1: max(x1, b.x1), y1: max(y1, b.y1)) }
    }

    private struct Label { let field: SimField; let box: Box }
    private final class Num {
        let value: Double
        let side: Double?
        let box: Box
        init(value: Double, side: Double?, box: Box) { self.value = value; self.side = side; self.box = box }
    }

    static func norm(_ s: String) -> String {
        let drop = Set(" \t.:：,_-()（）")
        return String(s.lowercased().filter { !drop.contains($0) })
    }

    /// 這個字可能是標籤的一部分（低信心分數也保留）
    static func isLabelWord(_ text: String) -> Bool {
        let k = norm(text)
        return k.count >= 3 && aliases.contains { $0.1.contains { $0.contains(k) } }
    }

    private static func box(_ w: OCRWord) -> Box { Box(x0: w.x0, y0: w.y0, x1: w.x1, y1: w.y1) }

    /// 依位置把字分成行
    static func groupLines(_ words: [OCRWord]) -> [[OCRWord]] {
        if words.allSatisfy({ $0.line != nil }) {
            var map: [Int: [OCRWord]] = [:]
            var order: [Int] = []
            for w in words {
                if map[w.line!] == nil { order.append(w.line!) }
                map[w.line!, default: []].append(w)
            }
            return order.map { map[$0]!.sorted { $0.x0 < $1.x0 } }
        }
        let sorted = words.sorted { ($0.y0 + $0.y1) < ($1.y0 + $1.y1) }
        var lines: [[OCRWord]] = []
        for w in sorted {
            let cy = (w.y0 + w.y1) / 2
            if let i = lines.firstIndex(where: { l in
                let ref = l[0]
                return abs((ref.y0 + ref.y1) / 2 - cy) < max(ref.y1 - ref.y0, w.y1 - w.y0) * 0.6
            }) {
                lines[i].append(w)
            } else {
                lines.append([w])
            }
        }
        return lines.map { $0.sorted { $0.x0 < $1.x0 } }
    }

    /// 辨識引擎有時把「136.1」拆成「136.」「1」：同一行、靠很近的數字片段合併
    static func mergeSplitNumbers(_ line: [OCRWord]) -> [OCRWord] {
        var out: [OCRWord] = []
        for w in line {
            if var prev = out.last, w.x0 - prev.x1 < (w.y1 - w.y0) * 0.4,
               prev.text.range(of: #"^\d+[.,]$"#, options: .regularExpression) != nil,
               w.text.range(of: #"^\d{1,2}\D*$"#, options: .regularExpression) != nil {
                prev.text += w.text
                prev.x1 = w.x1
                prev.y0 = min(prev.y0, w.y0)
                prev.y1 = max(prev.y1, w.y1)
                out[out.count - 1] = prev
            } else {
                out.append(w)
            }
        }
        return out
    }

    /// 數字（可帶 L／R、正負號、單位、度數符號）
    private static let numRegex = try! NSRegularExpression(
        pattern: #"^([LR])?([+-]?(?:\d{1,3}(?:,\d{3})+|\d{1,5}(?:[.,]\d{1,2})?))(?:°|º|deg)?([LR])?(?:mph|yds?|yd|rpm|ft|m|s|sec|°)?$"#,
        options: [.caseInsensitive]
    )

    private static func findNumbers(_ lines: [[OCRWord]]) -> [Num] {
        var out: [Num] = []
        for line in lines {
            for (i, w) in line.enumerated() {
                let text = w.text.replacingOccurrences(of: " ", with: "")
                let ns = text as NSString
                guard let m = numRegex.firstMatch(in: text, range: NSRange(location: 0, length: ns.length)) else { continue }
                func group(_ k: Int) -> String? {
                    let r = m.range(at: k)
                    return r.location == NSNotFound ? nil : ns.substring(with: r)
                }
                guard let numText = group(2) else { continue }
                // 「3,120」是千分位；「12,5」是小數逗號
                let raw = numText.range(of: #",\d{3}$"#, options: .regularExpression) != nil
                    ? numText.replacingOccurrences(of: ",", with: "")
                    : numText.replacingOccurrences(of: ",", with: ".")
                guard let value = Double(raw) else { continue }
                var sideText = (group(1) ?? group(3))?.uppercased()
                var b = box(w)
                let gap = (w.y1 - w.y0) * 1.2
                // 方向字母分開辨識成另一個字：「4.8 L」「R 3.1」
                if sideText == nil, i + 1 < line.count, ["L", "R"].contains(line[i + 1].text.uppercased()), line[i + 1].x0 - w.x1 < gap {
                    sideText = line[i + 1].text.uppercased()
                    b = b.union(box(line[i + 1]))
                } else if sideText == nil, i > 0, ["L", "R"].contains(line[i - 1].text.uppercased()), w.x0 - line[i - 1].x1 < gap {
                    sideText = line[i - 1].text.uppercased()
                    b = b.union(box(line[i - 1]))
                }
                out.append(Num(value: value, side: sideText == "L" ? -1 : sideText == "R" ? 1 : nil, box: b))
            }
        }
        return out
    }

    private static func findLabels(_ lines: [[OCRWord]]) -> [Label] {
        var out: [Label] = []
        for line in lines {
            var used = Set<Int>()
            // 由長到短嘗試連續 1–3 個字組成的標籤
            for size in stride(from: 3, through: 1, by: -1) where size <= line.count {
                for i in 0...(line.count - size) {
                    let idx = Array(i..<(i + size))
                    if idx.contains(where: used.contains) { continue }
                    let words = idx.map { line[$0] }
                    let key = norm(words.map(\.text).joined())
                    guard let first = key.first, !first.isNumber else { continue }
                    guard let hit = aliases.first(where: { $0.1.contains(key) }) else { continue }
                    if out.contains(where: { $0.field == hit.0 }) { continue }
                    idx.forEach { used.insert($0) }
                    out.append(Label(field: hit.0, box: words.dropFirst().reduce(box(words[0])) { $0.union(box($1)) }))
                }
            }
        }
        return out
    }

    /// 標籤和數字的距離分數：同一行右邊最好，其次正下方、正上方
    static func score(_ label: Box, _ num: Box) -> Double? {
        let h = max(label.y1 - label.y0, 1)
        let lcx = (label.x0 + label.x1) / 2, lcy = (label.y0 + label.y1) / 2
        let ncx = (num.x0 + num.x1) / 2, ncy = (num.y0 + num.y1) / 2
        let maxDist = h * 8
        if abs(ncy - lcy) < h * 0.8 && num.x0 >= label.x1 - h * 0.3 {
            let dx = num.x0 - label.x1
            return dx < maxDist * 2 ? dx : nil
        }
        let overlap = min(label.x1, num.x1) - max(label.x0, num.x0)
        let sameColumn = overlap > 0 || abs(ncx - lcx) < max(label.x1 - label.x0, num.x1 - num.x0) * 0.6
        guard sameColumn else { return nil }
        if ncy > lcy {
            let dy = num.y0 - label.y1
            return dy < maxDist ? dy * 1.2 + h * 0.5 : nil
        }
        let dy = label.y0 - num.y1
        return dy < maxDist ? dy * 1.5 + h : nil
    }

    /// 解析辨識結果；found 是找到的欄位數
    static func parse(_ words: [OCRWord]) -> (shot: SimShot, found: Int) {
        let clean = words.filter { !$0.text.trimmingCharacters(in: .whitespaces).isEmpty }
        let lines = groupLines(clean).map(mergeSplitNumbers)
        let labels = findLabels(lines)
        let nums = findNumbers(lines)

        var pairs: [(label: Label, num: Num, score: Double)] = []
        for label in labels {
            guard let r = range[label.field] else { continue }
            for num in nums {
                let directional = label.field.directional
                let v = directional ? abs(num.value) : num.value
                let lo = directional ? 0 : r.lowerBound
                guard v >= lo, v <= r.upperBound, let s = score(label.box, num.box) else { continue }
                pairs.append((label, num, s))
            }
        }
        pairs.sort { $0.score < $1.score }
        var shot = SimShot()
        var used: [ObjectIdentifier] = []
        for p in pairs {
            if shot[p.label.field] != nil || used.contains(ObjectIdentifier(p.num)) { continue }
            var v = p.num.value
            if p.label.field.directional, let side = p.num.side { v = abs(v) * side }
            shot[p.label.field] = v
            used.append(ObjectIdentifier(p.num))
        }
        return (shot, shot.values.count)
    }

    /// 一行文字切成字：空白分隔，中文和英數字之間也切開（「桿頭速度95.2」→「桿頭速度」「95.2」）
    static func tokens(_ text: String) -> [Range<String.Index>] {
        guard let regex = try? NSRegularExpression(pattern: #"[\x{4E00}-\x{9FFF}]+|[^\s\x{4E00}-\x{9FFF}]+"#) else { return [] }
        let ns = text as NSString
        return regex.matches(in: text, range: NSRange(location: 0, length: ns.length)).compactMap { Range($0.range, in: text) }
    }
}

/// 用 iPhone 內建的文字辨識（Vision）讀模擬器照片，不用網路、不用 API Key
enum SimOCR {
    static func read(_ image: UIImage) async throws -> (shot: SimShot, found: Int) {
        let words = try await recognize(image)
        return SimOCRParser.parse(words)
    }

    static func recognize(_ image: UIImage) async throws -> [OCRWord] {
        guard let cg = image.cgImage else { return [] }
        let width = Double(cg.width), height = Double(cg.height)
        let orientation = CGImagePropertyOrientation(image.imageOrientation)
        // 方向轉過 90 度時，辨識座標以轉正後的圖為準
        let rotated = ([.left, .right, .leftMirrored, .rightMirrored] as [CGImagePropertyOrientation]).contains(orientation)
        let w = rotated ? height : width, h = rotated ? width : height

        return try await Task.detached(priority: .userInitiated) {
            let request = VNRecognizeTextRequest()
            request.recognitionLevel = .accurate
            request.usesLanguageCorrection = false
            request.recognitionLanguages = ["en-US", "zh-Hant"]
            try VNImageRequestHandler(cgImage: cg, orientation: orientation).perform([request])
            var out: [OCRWord] = []
            for (lineIndex, obs) in (request.results ?? []).enumerated() {
                guard let cand = obs.topCandidates(1).first else { continue }
                for r in SimOCRParser.tokens(cand.string) {
                    let rect = (try? cand.boundingBox(for: r))?.boundingBox ?? obs.boundingBox
                    out.append(OCRWord(
                        text: String(cand.string[r]),
                        x0: rect.minX * w, y0: (1 - rect.maxY) * h,
                        x1: rect.maxX * w, y1: (1 - rect.minY) * h,
                        line: lineIndex
                    ))
                }
            }
            return out
        }.value
    }
}

extension CGImagePropertyOrientation {
    init(_ o: UIImage.Orientation) {
        switch o {
        case .up: self = .up
        case .down: self = .down
        case .left: self = .left
        case .right: self = .right
        case .upMirrored: self = .upMirrored
        case .downMirrored: self = .downMirrored
        case .leftMirrored: self = .leftMirrored
        case .rightMirrored: self = .rightMirrored
        @unknown default: self = .up
        }
    }
}
