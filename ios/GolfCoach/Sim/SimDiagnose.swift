import Foundation

enum Severity: Int, Comparable {
    case high = 0, medium, low
    static func < (a: Severity, b: Severity) -> Bool { a.rawValue < b.rawValue }
}

struct SimDiagnosis: Identifiable, Equatable {
    var id: String
    var title: String
    var severity: Severity
    var evidence: [String]
    /// 建議先做的動作或測試
    var advice: [String]
}

struct EquipmentNote: Equatable, Hashable {
    enum Kind: String { case avoid, `try`, later }
    var kind: Kind
    var text: String

    var tag: String {
        switch kind {
        case .avoid: return "避免"
        case .try: return "可嘗試"
        case .later: return "進階備案"
        }
    }
}

/// 逐球球路的統計：只算同一球同時有出球方向和旋轉軸的球
struct FlightSummary: Equatable {
    struct Count: Equatable {
        var name: String
        var n: Int
    }
    /// 這次符合條件（未排除）的球數
    var total: Int
    /// 可判斷球路的球數（分母）
    var classified: Int
    /// 各球路的球數，多的在前
    var counts: [Count]
    /// 畫面、報告、AI 共用的一句說明
    var note: String

    /// 最多的球路；兩種一樣多時並列
    var main: String? {
        guard let first = counts.first else { return nil }
        var top: [String] = []
        for c in counts where c.n == first.n { top.append(c.name) }
        return top.count > 1 ? top.joined(separator: "／") + " 並列" : first.name
    }

    var countText: String {
        var parts: [String] = []
        for c in counts { parts.append("\(c.name) \(c.n) 球") }
        return parts.joined(separator: "、")
    }
}

enum DirectionPattern: String {
    case outToIn = "out-to-in", openFace = "open-face", inToOut = "in-to-out", closedFace = "closed-face"
}

struct SimAnalysis {
    var shots: [SimShot]
    var averages: [SimField: Double]
    var diagnoses: [SimDiagnosis]
    var equipment: [EquipmentNote]
    var flight: FlightSummary
    /// 最多的球路；兩種一樣多時並列；沒有可判斷的球時為 nil
    var ballFlight: String? { flight.main }
}

enum SimDiagnose {
    /// 右手打者出球偏左＝拉（pull），旋轉軸偏右＝右曲（fade）。左手打者相反。
    private static func pullSign(_ h: Handedness) -> Double { h == .right ? -1 : 1 }

    /// 依出球方向與旋轉軸給出常見的球路名稱
    static func classifyBallFlight(launchH: Double?, spinAxis: Double?, handedness: Handedness) -> String? {
        guard let launchH, let spinAxis else { return nil }
        let p = pullSign(handedness)
        let pull = launchH * p, fade = spinAxis * -p
        let start = pull > 2 ? "Pull" : pull < -2 ? "Push" : "Straight"
        let curve = fade > 10 ? "Slice" : fade > 2 ? "Fade" : fade < -10 ? "Hook" : fade < -2 ? "Draw" : ""
        if start == "Straight" { return curve.isEmpty ? "Straight" : curve }
        return curve.isEmpty ? start : "\(start) \(curve)"
    }

    /// 單一球的路徑／桿面型態；出球方向和旋轉軸必須來自同一球
    static func directionPattern(launchH: Double?, spinAxis: Double?, handedness: Handedness) -> DirectionPattern? {
        guard let launchH, let spinAxis else { return nil }
        let p = pullSign(handedness)
        let pull: Double = launchH * p
        let fade: Double = spinAxis * -p
        if pull > 2, fade > 2 { return .outToIn }
        if pull < -2, fade > 2 { return .openFace }
        if pull < -2, fade < -2 { return .inToOut }
        if pull > 2, fade < -2 { return .closedFace }
        return nil
    }

    private static func hasDirection(_ s: SimShot) -> Bool { s[.launchH] != nil && s[.spinAxis] != nil }

    /// 逐球分類後彙總，不用兩個欄位各自的平均來猜球路
    static func summarizeFlights(_ shots: [SimShot], handedness: Handedness) -> FlightSummary {
        var names: [String] = []
        var counts: [String: Int] = [:]
        var classified = 0
        for s in shots {
            guard let name = classifyBallFlight(launchH: s[.launchH], spinAxis: s[.spinAxis], handedness: handedness) else { continue }
            classified += 1
            if counts[name] == nil { names.append(name) }
            counts[name, default: 0] += 1
        }
        var list: [FlightSummary.Count] = []
        for name in names { list.append(FlightSummary.Count(name: name, n: counts[name] ?? 0)) }
        // 穩定排序：同球數保持出現順序
        let ordered = list.enumerated().sorted { (a: (offset: Int, element: FlightSummary.Count), b: (offset: Int, element: FlightSummary.Count)) -> Bool in
            a.element.n != b.element.n ? a.element.n > b.element.n : a.offset < b.offset
        }
        var sorted: [FlightSummary.Count] = []
        for x in ordered { sorted.append(x.element) }
        var summary = FlightSummary(total: shots.count, classified: classified, counts: sorted, note: "")
        let missing = shots.count - classified
        if shots.isEmpty {
            summary.note = "沒有可用的球"
        } else if classified == 0 {
            summary.note = "球路資料不足：同一球要同時有出球方向和旋轉軸才能判斷（可判斷 0 球／共 \(shots.count) 球）"
        } else {
            summary.note = "可判斷 \(classified) 球（共 \(shots.count) 球）：\(summary.countText)"
            if missing > 0 { summary.note += "；\(missing) 球缺出球方向或旋轉軸，沒有算進球路" }
        }
        return summary
    }

    /// 依這支桿「能怎麼調」，把通用的調整方向轉成做得到的具體做法；沒有球具資料時用通用說法。
    private struct Adjust {
        let known: Bool
        let back, heel, toe, loft, lie: Bool

        init(_ equipment: BagClub?) {
            let adj = equipment?.adjustable
            known = adj != nil
            back = adj.map { $0.weights.contains(.back) } ?? true
            heel = adj?.weights.contains(.heel) ?? false
            toe = adj?.weights.contains(.toe) ?? false
            loft = adj?.sleeveLoft ?? true
            lie = adj?.sleeveLie ?? false
        }

        /// 會讓桿面更關閉的調整（抗右曲／Draw 設定）
        var closingMoves: [String] {
            guard known else { return ["Draw 配重", "關閉桿面", "調高傾角"] }
            return [heel ? "配重移往跟部" : nil, lie ? "套筒調直立（Upright）" : nil, loft ? "套筒加大桿面角度（會讓桿面看起來更關）" : nil].compactMap { $0 }
        }

        /// 會讓桿面更開的調整（抗左曲／Fade 設定）
        var openingMoves: [String] {
            guard known else { return ["Fade 配重", "打開桿面"] }
            return [toe ? "配重移往趾部" : nil, lie ? "套筒調平（Flat）" : nil].compactMap { $0 }
        }
    }

    private static func f(_ n: Double, _ digits: Int = 1) -> String { String(format: "%.\(digits)f", n) }

    static func analyze(_ session: SimSession) -> SimAnalysis {
        let equipmentSpec = session.equipment
        let adjust = Adjust(equipmentSpec)
        let shots = session.activeShots
        var averages: [SimField: Double] = [:]
        for k in SimField.allCases { averages[k] = SimMath.average(shots, k) }

        var diagnoses: [SimDiagnosis] = []
        var equipment: [EquipmentNote] = []
        let flight = summarizeFlights(shots, handedness: session.handedness)
        guard !shots.isEmpty else { return SimAnalysis(shots: shots, averages: averages, diagnoses: [], equipment: [], flight: flight) }

        let driver = SimMath.isDriver(session.club)
        let p = pullSign(session.handedness)
        let cs = averages[.clubSpeed]
        func range(_ k: SimField) -> IdealRange? { SimRanges.ideal(k, club: session.club, clubSpeed: cs) }
        let smash = averages[.smash], spin = averages[.spin], launchV = averages[.launchV]
        let aoa = averages[.aoa], spinLoft = averages[.spinLoft]
        let pullLabel = session.handedness == .right ? "左" : "右"
        let fadeLabel = session.handedness == .right ? "右" : "左"

        // 1. 打點偏低：上打、夾角小，理論上後旋應該偏低，實際卻是低起飛＋高後旋＋低效率
        let smashMin = range(.smash)?.min ?? 1.45
        let spinRange = range(.spin), launchRange = range(.launchV)
        var lowStrike = false
        if driver, let smash, let spin, let launchV, let spinMax = spinRange?.max, let launchMin = launchRange?.min,
           smash < smashMin - 0.02, spin > spinMax + 300, launchV < launchMin {
            lowStrike = true
            var evidence = [
                "擊球效率 \(f(smash, 2))（理想 \(range(.smash)?.text ?? "")）",
                "起飛角 \(f(launchV))°，低於理想 \(launchRange?.text ?? "")",
                "後旋 \(Int(spin.rounded())) rpm，高於理想 \(spinRange?.text ?? "")",
            ]
            if let aoa, aoa >= 0 { evidence.append("入射角 \(f(aoa))° 是上打，正常應該讓後旋變少，數據卻相反") }
            if let spinLoft, spinLoft < 14 { evidence.append("後旋夾角只有 \(f(spinLoft))°，卻打出高後旋，符合打在桿面下緣的齒輪效應") }
            diagnoses.append(SimDiagnosis(
                id: "low-strike", title: "打點偏低，打在桿面下半部（垂直齒輪效應）", severity: .high, evidence: evidence,
                advice: ["Tee 插高約半顆球，讓球的上半部有一半露出桿頭頂緣", "桿面貼打點貼紙（或噴腳粉）確認實際打點是否偏低、偏跟部"]
            ))
        }

        // 2. 打點偏高：起飛角過高、後旋過低
        if driver, let launchV, let spin, let launchMax = launchRange?.max, let spinMin = spinRange?.min,
           launchV > launchMax + 2, spin < spinMin - 300 {
            diagnoses.append(SimDiagnosis(
                id: "high-strike", title: "打點偏高，打在桿面上半部", severity: .medium,
                evidence: ["起飛角 \(f(launchV))°（理想 \(launchRange?.text ?? "")）", "後旋 \(Int(spin.rounded())) rpm（理想 \(spinRange?.text ?? "")）"],
                advice: ["Tee 降低一點，確認打點貼紙的位置"]
            ))
        }

        // 3. 出球方向＋曲球：逐球判斷路徑與桿面，再看哪一種佔多數
        var patterned: [(shot: SimShot, pattern: DirectionPattern?)] = []
        for shot in shots where hasDirection(shot) {
            patterned.append((shot, directionPattern(launchH: shot[.launchH], spinAxis: shot[.spinAxis], handedness: session.handedness)))
        }
        var patternCount: [DirectionPattern: Int] = [:]
        var patternOrder: [DirectionPattern] = []
        for x in patterned {
            guard let pt = x.pattern else { continue }
            if patternCount[pt] == nil { patternOrder.append(pt) }
            patternCount[pt, default: 0] += 1
        }
        // 多數：超過可判斷球數的一半，且至少 2 球（整場只有 1 球可判斷時照樣判斷，但標明僅供參考）
        var dominant: (pattern: DirectionPattern, n: Int)?
        for pt in patternOrder {
            let n = patternCount[pt] ?? 0
            if n * 2 > flight.classified, n >= 2 || flight.classified == 1 { dominant = (pt, n); break }
        }
        if let dominant {
            var group: [SimShot] = []
            for x in patterned where x.pattern == dominant.pattern { group.append(x.shot) }
            let groupLaunchH: Double = SimMath.average(group, .launchH) ?? 0
            let groupAxis: Double = SimMath.average(group, .spinAxis) ?? 0
            let startPull: Double = groupLaunchH * p
            let curveFade: Double = groupAxis * -p
            let single = flight.classified == 1
            var evidenceDir: [String] = [
                single ? "只有 1 球可判斷球路，僅供參考，多打幾球再確認" : "可判斷球路的 \(flight.classified) 球中有 \(dominant.n) 球是這個球路",
                "這些球的出球方向平均 \(SimField.launchH.format(groupLaunchH))（理想左右 2° 內）",
                "旋轉軸平均 \(SimField.spinAxis.format(groupAxis))（理想左右 3° 內）",
            ]
            if let path = SimMath.average(group, .clubPath) { evidenceDir.append("桿頭路徑 \(SimField.clubPath.format(path))") }
            func cap(_ sev: Severity) -> Severity { single && sev == .high ? .medium : sev }
            switch dominant.pattern {
            case .outToIn:
                diagnoses.append(SimDiagnosis(
                    id: "out-to-in",
                    title: "揮桿路徑由外向內（Pull \(curveFade > 10 ? "Slice" : "Fade")：起球偏\(pullLabel)、往\(fadeLabel)曲）",
                    severity: cap(startPull > 4 || curveFade > 5 ? .high : .medium), evidence: evidenceDir,
                    advice: [
                        "站姿微關（後腳往後退半步），讓肩膀和腳尖線對齊目標\(fadeLabel)側",
                        "練習由內側往「\(session.handedness == .right ? "一點鐘" : "十一點鐘")方向」送桿，先把出球方向收斂到左右 2° 內",
                    ]
                ))
                let closing = adjust.closingMoves
                if !closing.isEmpty {
                    equipment.append(EquipmentNote(kind: .avoid, text: "暫時不要調成抗\(fadeLabel)曲（\(closing.joined(separator: "／"))）：起球已經偏\(pullLabel)，關閉桿面會讓球起得更\(pullLabel)，變成大\(pullLabel)拉（Dead Pull）"))
                }
            case .openFace:
                diagnoses.append(SimDiagnosis(
                    id: "open-face",
                    title: "桿面開放（Push \(curveFade > 10 ? "Slice" : "Fade")：起球偏\(fadeLabel)、繼續往\(fadeLabel)曲）",
                    severity: cap(.high), evidence: evidenceDir,
                    advice: ["檢查握桿（可稍微加強握）與擊球時桿面是否打開", "練習時刻意讓前臂在擊球區旋轉關閉桿面"]
                ))
                let closing = adjust.closingMoves
                if !adjust.known {
                    equipment.append(EquipmentNote(kind: .try, text: "可考慮把配重往跟部或調成抗\(fadeLabel)設定（Draw），幫助桿面閉合"))
                } else if !closing.isEmpty {
                    equipment.append(EquipmentNote(kind: .try, text: "這支桿可以：\(closing.joined(separator: "、"))，幫助桿面閉合、減少往\(fadeLabel)曲"))
                } else {
                    equipment.append(EquipmentNote(kind: .later, text: "這支桿沒有抗\(fadeLabel)的調整，若握桿和桿面修正後仍偏\(fadeLabel)，可考慮試打 Draw 版本的桿頭"))
                }
            case .inToOut:
                diagnoses.append(SimDiagnosis(
                    id: "in-to-out", title: "揮桿路徑由內向外（Push \(curveFade < -10 ? "Hook" : "Draw")）",
                    severity: cap(startPull < -4 ? .medium : .low), evidence: evidenceDir,
                    advice: ["下桿讓身體持續轉動，避免手臂往外推送", "站姿與肩線對齊目標，避免過度關閉"]
                ))
            case .closedFace:
                diagnoses.append(SimDiagnosis(
                    id: "closed-face", title: "桿面關閉（Pull \(curveFade < -10 ? "Hook" : "Draw")）",
                    severity: cap(.high), evidence: evidenceDir,
                    advice: ["檢查握桿是否過強，擊球時避免手腕過早翻轉"]
                ))
                equipment.append(EquipmentNote(kind: .avoid, text: "不要再加抗\(fadeLabel)（Draw）設定，可考慮把配重移回中性或後方"))
                let opening = adjust.openingMoves
                if adjust.known, !opening.isEmpty {
                    equipment.append(EquipmentNote(kind: .try, text: "這支桿可以：\(opening.joined(separator: "、"))，減少桿面過度關閉"))
                }
            }
        }
        // 左右兩邊的球都有、沒有一種佔多數：先處理一致性，不給路徑建議
        var mixedFlight: String?
        if dominant == nil, flight.classified >= 2 {
            var curveRight = false, curveLeft = false, startPull = false, startPush = false
            for x in patterned {
                let pv: Double = (x.shot[.launchH] ?? 0) * p
                let fv: Double = (x.shot[.spinAxis] ?? 0) * -p
                if fv > 2 { curveRight = true }
                if fv < -2 { curveLeft = true }
                if pv > 2 { startPull = true }
                if pv < -2 { startPush = true }
            }
            if (curveRight && curveLeft) || (startPull && startPush) {
                mixedFlight = "球路左右兩邊都有（\(flight.countText)），沒有一種佔多數，先不判斷路徑或桿面"
            }
        }

        // 4. 擊球效率偏低但不是上下打點的典型樣子：可能是跟部／趾部
        if let smash, smash < smashMin - 0.02, !lowStrike {
            diagnoses.append(SimDiagnosis(
                id: "low-smash", title: "擊球效率偏低，打點偏離甜蜜點", severity: .medium,
                evidence: ["擊球效率 \(f(smash, 2))（理想 \(range(.smash)?.text ?? "")）"],
                advice: ["用打點貼紙確認是偏跟部、趾部，還是偏上下", "先用七、八成力量打 10 球，把打點集中再加速"]
            ))
        }

        // 5. 一號木下打
        if driver, let aoa, aoa < 0 {
            diagnoses.append(SimDiagnosis(
                id: "negative-aoa", title: "一號木向下擊球（入射角為負）", severity: .medium,
                evidence: ["入射角平均 \(f(aoa))°（理想 +2° ～ +5°）"],
                advice: ["球位放在前腳跟內側，Tee 架高", "準備時上半身微微往後傾，讓桿頭在最低點之後才擊球"]
            ))
        }

        // 6. 一致性
        let launchHSpread = SimMath.spread(shots, .launchH)
        let carrySpread = SimMath.spread(shots, .carry)
        if mixedFlight != nil || (launchHSpread ?? 0) > 4 || (carrySpread ?? 0) > 15 {
            var evidence: [String] = []
            if let mixedFlight { evidence.append(mixedFlight) }
            if let launchHSpread { evidence.append("出球方向的差距 \(f(launchHSpread))°") }
            if let carrySpread { evidence.append("飛行距離的差距 \(f(carrySpread)) 碼") }
            var advice = ["固定準備流程與球位，每次調整只改一件事，再打 5 球比較"]
            if mixedFlight != nil { advice.insert("先固定站位、球位和瞄準，打 5 球看出球方向能不能收斂到同一側，再來判斷路徑或桿面", at: 0) }
            diagnoses.append(SimDiagnosis(
                id: "consistency", title: mixedFlight != nil ? "球路左右不一，擊球一致性不足" : "每球差異大，擊球一致性不足",
                severity: mixedFlight != nil ? .medium : .low, evidence: evidence, advice: advice
            ))
        }

        // 7. 節奏
        if let tempo = session.validTempo, tempo.ratio < 2.5 || tempo.ratio > 3.5 {
            diagnoses.append(SimDiagnosis(
                id: "tempo", title: tempo.ratio < 2.5 ? "上桿偏快，節奏比偏低" : "上桿偏慢，節奏比偏高", severity: .low,
                evidence: ["上桿 \(f(tempo.backswing, 2)) 秒／下桿 \(f(tempo.downswing, 2)) 秒，比例 \(f(tempo.ratio)) : 1（常見約 3 : 1）"],
                advice: ["用口令「一、二、三－打」練習，讓上桿時間約為下桿的 3 倍"]
            ))
        }

        // 球具：低彈道先調打點，不急著換配置；輕桿身＋左右不穩可考慮加重
        if lowStrike {
            if adjust.back {
                equipment.append(EquipmentNote(kind: .try, text: "重配重先放在後方（Back），深重心可提高容錯並幫助拉高彈道"))
            }
            if adjust.loft {
                let reason = "低彈道的主因是打點，不是角度"
                if let i = equipment.firstIndex(where: { $0.kind == .avoid && $0.text.contains("桿面角度") }) {
                    equipment[i].text += "；也不要用加大桿面角度來救彈道，\(reason)"
                } else {
                    equipment.append(EquipmentNote(kind: .avoid, text: "先不要調高桿面角度（Higher）來救彈道：\(reason)"))
                }
            }
        }
        if let shaftWeight = equipmentSpec?.shaftWeight, shaftWeight <= 45, let smash {
            // 用每球偏離的絕對值平均，左右兩邊的球不會互相抵銷
            var offline: [Double] = []
            for shot in shots { if let v = shot[.launchH] { offline.append(abs(v)) } }
            let meanOffline: Double = offline.isEmpty ? 0 : offline.reduce(0, +) / Double(offline.count)
            let unstable = (launchHSpread ?? 0) > 5 || meanOffline > 5
            if smash < 1.45 || unstable {
                equipment.append(EquipmentNote(kind: .later, text: "調整 Tee 高與打點後，若出球方向仍常偏超過 5° 或擊球效率無法突破 1.45，可試打重約 10 克的桿身（\(shaftWeight) 克 → \(shaftWeight + 10) 克級），幫助感受桿頭、穩定下桿"))
            }
        }

        // 穩定排序：同嚴重度保持原本順序
        let sorted = diagnoses.enumerated().sorted { a, b in
            a.element.severity != b.element.severity ? a.element.severity < b.element.severity : a.offset < b.offset
        }.map(\.element)
        return SimAnalysis(shots: shots, averages: averages, diagnoses: sorted, equipment: equipment, flight: flight)
    }
}
