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
        /// 原始文字有沒有小數點
        let hasDecimal: Bool
        /// L／R 和數字黏在同一個字裡（「50R」）
        let glued: Bool
        /// 左右方向欄位用的另一種讀法：「22.21」是「22.2 L」、「50R」是「5.0 R」
        var dirAlt: Double?
        init(value: Double, side: Double?, box: Box, hasDecimal: Bool, glued: Bool, dirAlt: Double?) {
            self.value = value; self.side = side; self.box = box
            self.hasDecimal = hasDecimal; self.glued = glued; self.dirAlt = dirAlt
        }
    }

    /// 標籤後面常帶單位（Carry yds、Ball Speed mph），比對前拿掉
    private static let unitSuffix = try! NSRegularExpression(pattern: "(yds|yd|mph|rpm|ft|sec|deg|°|º|m|s)+$")

    static func editDistance(_ a: String, _ b: String) -> Int {
        let a = Array(a), b = Array(b)
        if a.isEmpty { return b.count }
        if b.isEmpty { return a.count }
        var prev = Array(0...b.count)
        for i in 1...a.count {
            var cur = [i] + Array(repeating: 0, count: b.count)
            for j in 1...b.count {
                cur[j] = min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] == b[j - 1] ? 0 : 1))
            }
            prev = cur
        }
        return prev[b.count]
    }

    private static func isAsciiLetters(_ s: String) -> Bool {
        !s.isEmpty && s.allSatisfy { $0.isASCII && $0.isLetter }
    }

    /// 找標籤：完全相同最好；辨識常掉字或認錯一兩個字母（「all Speed」「Flight Ti」），容許小誤差
    static func matchAlias(_ text: String) -> SimField? {
        let raw = norm(text)
        guard let first = raw.first, !first.isNumber else { return nil }
        let ns = raw as NSString
        let stripped = unitSuffix.stringByReplacingMatches(in: raw, range: NSRange(location: 0, length: ns.length), withTemplate: "")
        let keys = Array(Set([raw, stripped])).filter { !$0.isEmpty }.sorted { $0.count > $1.count }
        for key in keys {
            if let hit = aliases.first(where: { $0.1.contains(key) }) { return hit.0 }
        }
        // 中文標籤不做模糊比對
        for key in keys where isAsciiLetters(key) && key.count >= 5 {
            var best: (field: SimField, d: Double)?
            for (field, names) in aliases {
                for n in names where isAsciiLetters(n) && n.count >= 5 {
                    let allowed: Double = n.count >= 9 ? 2 : 1
                    // 後段被截掉也算（「flightti」→ flighttime），至少要 6 個字母
                    let d = key.count >= 6 && n.hasPrefix(key) ? 0.5 : Double(editDistance(key, n))
                    if d <= allowed && (best == nil || d < best!.d) { best = (field, d) }
                }
            }
            if let best { return best.field }
        }
        return nil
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
                let gluedSide = sideText != nil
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
                let glued = gluedSide
                let trimmed = w.text.trimmingCharacters(in: .whitespaces)
                var dirAlt: Double?
                // 「22.21」：L 被認成 1
                if sideText == nil, trimmed.range(of: #"^\d+\.\d[1lI|]$"#, options: .regularExpression) != nil,
                   let v = Double(trimmed.dropLast()) { dirAlt = -v }
                out.append(Num(value: value, side: sideText == "L" ? -1 : sideText == "R" ? 1 : nil, box: b,
                               hasDecimal: raw.contains("."), glued: glued, dirAlt: dirAlt))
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
                    // 標籤裡不會有數字：含數字的字（數值）不併進標籤
                    if words.contains(where: { $0.text.contains(where: \.isNumber) }) { continue }
                    guard let field = matchAlias(words.map(\.text).joined()) else { continue }
                    if out.contains(where: { $0.field == field }) { continue }
                    idx.forEach { used.insert($0) }
                    out.append(Label(field: field, box: words.dropFirst().reduce(box(words[0])) { $0.union(box($1)) }))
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

        // 這個畫面的數字大多有小數點時，左右方向欄位的「50R」多半是「5.0 R」漏了小數點
        let small = nums.filter { $0.value < 1000 }
        if small.count >= 4, Double(small.filter(\.hasDecimal).count) / Double(small.count) >= 0.7 {
            for n in nums where !n.hasDecimal && n.glued && n.value >= 10 && n.value < 1000 {
                if let side = n.side { n.dirAlt = n.value / 10 * side }
            }
        }

        var pairs: [(label: Label, num: Num, score: Double)] = []
        for label in labels {
            guard let r = range[label.field] else { continue }
            for num in nums {
                let directional = label.field.directional
                let v = directional ? abs(num.dirAlt ?? num.value) : num.value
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
            if p.label.field.directional {
                if let alt = p.num.dirAlt { v = alt } else if let side = p.num.side { v = abs(v) * side }
            }
            shot[p.label.field] = v
            used.append(ObjectIdentifier(p.num))
        }
        let found = shot.values.count
        shot.shotType = findShotType(lines)
        return (shot, found)
    }

    /// 從畫面文字找球桿：Driver、3 Wood、3W、4 Hybrid、7 Iron、7i、PW…；只回傳 App 選單裡有的球桿
    static func findClub(_ texts: [String]) -> String? {
        let t = texts.map { String($0.lowercased().filter { $0.isASCII && ($0.isLetter || $0.isNumber) }) }.filter { !$0.isEmpty }
        let wedges = ["pw": "P 桿", "gw": "A 桿", "aw": "A 桿", "uw": "A 桿", "sw": "S 桿", "lw": "L 桿"]
        func pick(_ n: Int, _ kind: String) -> String? {
            if n == 1 && kind == "wood" { return "1 號木" }
            let name = kind == "wood" ? "\(n) 號木" : kind == "hybrid" ? "\(n) 號小雞腿" : "\(n) 號鐵"
            return ShotSetup.clubs.contains(name) ? name : nil
        }
        func kindOf(_ w: String) -> String? {
            if ["wood", "fw", "fairway"].contains(w) { return "wood" }
            if ["hybrid", "hyb", "ut", "utility", "rescue"].contains(w) { return "hybrid" }
            if ["iron", "irn"].contains(w) { return "iron" }
            return nil
        }
        for (i, w) in t.enumerated() {
            if ["driver", "1w", "dr"].contains(w) { return "1 號木" }
            if let c = wedges[w] { return c }
            if i + 1 < t.count, t[i + 1] == "wedge",
               let c = ["pitching": "P 桿", "gap": "A 桿", "sand": "S 桿", "lob": "L 桿"][w] { return c }
            // 「7i」「3w」「4h」「7iron」
            if let first = w.first, let n = first.wholeNumberValue, n >= 1, w.count >= 2 {
                let rest = String(w.dropFirst())
                let k: String? = rest.hasPrefix("w") ? "wood" : rest.hasPrefix("i") ? "iron"
                    : ["h", "hy", "hybrid", "ut"].contains(rest) ? "hybrid" : nil
                if let k, ["w", "wood", "i", "iron", "h", "hy", "hybrid", "ut"].contains(rest), let c = pick(n, k) { return c }
            }
            // 「7 Iron」「3 Wood」「4 Hybrid」
            if w.count == 1, let n = w.first?.wholeNumberValue, n >= 1, i + 1 < t.count, let k = kindOf(t[i + 1]),
               let c = pick(n, k) { return c }
        }
        return nil
    }

    /// 球路文字（Pull Fade、Straight Draw…）；只認常見球路字
    static func findShotType(_ lines: [[OCRWord]]) -> String? {
        let dir = ["pull", "push", "straight", "center"]
        let curve = ["fade", "draw", "slice", "hook", "straight"]
        var single: String?
        for line in lines {
            let t = line.map { String($0.text.lowercased().filter { $0.isASCII && $0.isLetter }) }
            for i in t.indices {
                if dir.contains(t[i]), i + 1 < t.count, curve.contains(t[i + 1]) {
                    return t[i].capitalized + " " + t[i + 1].capitalized
                }
                if single == nil, ["fade", "draw", "slice", "hook", "pull", "push"].contains(t[i]) { single = t[i].capitalized }
            }
        }
        return single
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
    static func read(_ image: UIImage) async throws -> (shot: SimShot, found: Int, club: String?) {
        let words = try await recognize(image)
        let r = SimOCRParser.parse(words)
        return (r.shot, r.found, SimOCRParser.findClub(words.map(\.text)))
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
