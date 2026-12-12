import Foundation

/// 不用網路、不用 API 的規則教練：依姿勢數據（和這一球的模擬器數據）挑出最該先處理的一件事。
/// 回傳格式和 AI 教練相同，畫面可以共用。邏輯與網頁版 web/src/coach/rules.ts 相同。
enum RuleCoach {
    private struct Finding {
        var priority: Int
        var headline: String
        var evidence: [String]
        var drill: String
        var retest: String
    }

    private static func f2(_ v: Double) -> String { String(format: "%.2f", v) }
    private static func f1(_ v: Double) -> String { String(format: "%.1f", v) }
    private static func f0(_ v: Double) -> String { String(format: "%.0f", v) }

    static func feedback(setup: ShotSetup, metrics m: SwingMetrics, simLink: SimLink? = nil) -> CoachFeedback {
        let gaps = dataGaps(simLink)

        let unreliable = m.issues.contains { $0.contains("不可靠") || $0.contains("偵測不穩定") || $0.contains("找不到擊球") }
        if !m.hasSwing || m.validFrameRatio < 0.6 || unreliable {
            return CoachFeedback(
                headline: "這支影片需要重拍",
                evidence: m.issues.isEmpty ? ["找不到完整的揮桿階段。"] : m.issues,
                drill: "手機架在腰的高度、距離約 3 公尺，讓頭頂到球桿最高點、雙腳到球都在畫面內，拍完整揮桿到收桿。",
                retestMetric: "重新分析後，四個動作階段都有時間、有效偵測畫格 80% 以上。",
                confidence: "low",
                needsReshoot: true,
                reshootReason: m.issues.first ?? "人或球桿可能出框，或偵測不到完整揮桿。",
                dataGaps: gaps)
        }

        let findings = (postureFindings(setup, m) + simFindings(setup, simLink)).sorted { $0.priority > $1.priority }
        let lowQuality = m.validFrameRatio < 0.8 || !m.issues.isEmpty
        let confidence = lowQuality ? "low" : "medium"

        guard let main = findings.first else {
            return CoachFeedback(
                headline: "這一球的動作數據在正常範圍",
                evidence: [
                    m.tempoRatio.map { "節奏比 \(f1($0)) : 1，在常見的 2.5–3.5 之間。" } ?? "節奏數據正常。",
                    "頭部與軀幹角度變化沒有超出門檻。",
                ],
                drill: "用同樣的節奏再打 5 球並錄影，看看動作是不是每一球都一樣；穩定比單球漂亮更重要。",
                retestMetric: "5 球的節奏比差距在 0.4 以內。",
                confidence: confidence, needsReshoot: false, reshootReason: "", dataGaps: gaps)
        }
        let others = findings.dropFirst().prefix(3).map { "其他觀察：\($0.headline)" }
        return CoachFeedback(headline: main.headline, evidence: main.evidence + others, drill: main.drill,
                             retestMetric: main.retest, confidence: confidence, needsReshoot: false,
                             reshootReason: "", dataGaps: gaps)
    }

    private static func postureFindings(_ setup: ShotSetup, _ m: SwingMetrics) -> [Finding] {
        var out: [Finding] = []
        let back = m.backswingSeconds ?? 0, down = m.downswingSeconds ?? 0
        if let tempo = m.tempoRatio, tempo < 2.3 {
            out.append(Finding(priority: 80, headline: "下桿啟動太急，節奏偏快",
                               evidence: ["節奏比 \(f1(tempo)) : 1（常見約 3 : 1）；上桿 \(f2(back)) 秒、下桿 \(f2(down)) 秒。"],
                               drill: "打 10 球，上桿心裡數「一、二、三」，到頂點後數「四」才下桿；先用 7 成力，重點是頂點完成轉肩再啟動。",
                               retest: "同機位重拍，節奏比回到 2.7–3.3。"))
        } else if let tempo = m.tempoRatio, tempo > 3.8 {
            out.append(Finding(priority: 60, headline: "上桿太慢或頂點停太久",
                               evidence: ["節奏比 \(f1(tempo)) : 1（常見約 3 : 1）；上桿 \(f2(back)) 秒。"],
                               drill: "打 10 球，上桿和下桿用同一個連續的「一～二～三、四」節拍，不要在頂點停住；可以用手機節拍器 70–80 BPM。",
                               retest: "同機位重拍，節奏比回到 2.7–3.3。"))
        }

        if let up = m.headShiftY, up > 0.12 {
            out.append(Finding(priority: 70, headline: "擊球時身體起身、頭部抬高",
                               evidence: ["準備到擊球，頭部往上移了約 \(BodyUnits.cm(up)) 公分。"],
                               drill: "打 10 球，想像頭頂被一隻手壓住，擊球後眼睛還看著球原本的位置一拍；先用半揮桿。",
                               retest: "頭部上下移動在 4 公分以內。"))
        } else if let up = m.headShiftY, up < -0.15 {
            out.append(Finding(priority: 55, headline: "下桿時身體下沉",
                               evidence: ["準備到擊球，頭部往下移了約 \(BodyUnits.cm(-up)) 公分。"],
                               drill: "打 10 球，下桿時想像左腳往地面踩、把身體往上撐住，保持準備時的高度。",
                               retest: "頭部上下移動在 4 公分以內。"))
        }

        if setup.cameraAngle == .downTheLine {
            if let a = m.torsoTiltAddress, let i = m.torsoTiltImpact, a - i > 8 {
                out.append(Finding(priority: 75, headline: "擊球時提早起身（前傾角跑掉）",
                                   evidence: ["軀幹前傾從準備 \(f0(a))° 變成擊球 \(f0(i))°，少了 \(f0(a - i))°。"],
                                   drill: "屁股後面放一張椅子或球袋，準備時臀部輕碰；打 10 球半揮桿，擊球時臀部仍要碰到它。",
                                   retest: "擊球時的前傾角和準備時相差 5° 以內。"))
            }
            if let hx = m.headShiftX, abs(hx) > 0.25 {
                out.append(Finding(priority: 50, headline: "頭部前後移動過大",
                                   evidence: ["後方機位看，準備到擊球頭部水平移動約 \(BodyUnits.cm(abs(hx))) 公分。"],
                                   drill: "打 10 球，準備時在頭部位置對應的地面放一個參考物，揮桿時頭不要越過它。",
                                   retest: "頭部水平位移在 8 公分以內。"))
            }
        } else {
            // 正面機位：右手球友的目標方向在畫面右方
            func toTarget(_ v: Double?) -> Double? { v.map { setup.handedness == .right ? $0 : -$0 } }
            let head = toTarget(m.headShiftX)
            if let head, head > 0.2 {
                out.append(Finding(priority: 72, headline: "擊球時頭部往目標衝",
                                   evidence: ["正面機位看，擊球時頭部往目標方向移動約 \(BodyUnits.cm(head)) 公分；擊球時頭最好留在球後方。"],
                                   drill: "打 10 球，在頭部前方（目標側）放一根球桿當界線，擊球前頭不能越線；想像骨盆往目標移、頭留在原地。",
                                   retest: "擊球時頭部往目標方向的位移小於 5 公分。"))
            } else if let head, head < -0.35 {
                out.append(Finding(priority: 58, headline: "身體往後倒，重心留在後腳",
                                   evidence: ["正面機位看，擊球時頭部往後（遠離目標）移動約 \(BodyUnits.cm(-head)) 公分。"],
                                   drill: "打 10 球，收桿時後腳腳尖點地、重心全部在前腳停 3 秒；做不到就先放慢速度。",
                                   retest: "頭部往後的位移小於 13 公分。"))
            }
            if let hip = toTarget(m.hipShiftX), hip < -0.05, (head ?? 0) <= 0.2 {
                out.append(Finding(priority: 52, headline: "下桿骨盆沒有往目標移動",
                                   evidence: ["正面機位看，擊球時骨盆反而往後移動約 \(BodyUnits.cm(-hip)) 公分。"],
                                   drill: "打 10 球，下桿第一個動作是前膝往目標方向推、骨盆跟著移，上半身晚一拍才轉。",
                                   retest: "擊球時骨盆往目標方向移動 3 公分以上。"))
            }
        }
        return out
    }

    /// 這一球有模擬器數據時，補上影片看不出來的桿面、路徑與打點
    private static func simFindings(_ setup: ShotSetup, _ link: SimLink?) -> [Finding] {
        guard let link else { return [] }
        var out: [Finding] = []
        let driver = SimMath.isDriver(setup.club)
        let v = link.values
        let smash = v[.smash] ?? {
            guard let b = v[.ballSpeed], let c = v[.clubSpeed], c > 0 else { return nil }
            return b / c
        }()
        let good = driver ? 1.42 : 1.3
        if let smash, smash < good - 0.05 {
            out.append(Finding(priority: 65, headline: "擊球點偏離甜蜜點",
                               evidence: ["擊球效率 \(f2(smash))（\(driver ? "一號木" : "這支桿")理想約 \(f2(good)) 以上）。"],
                               drill: "桿面貼一張打點貼紙或噴腳粉，打 10 球記錄打點位置；先用 7 成力把打點集中到中間。",
                               retest: "擊球效率回到 \(f2(good)) 以上。"))
        }
        if let face = v[.faceAngle], let path = v[.clubPath] {
            let f2p = face - path
            if abs(f2p) > 4 {
                let curveRight = f2p > 0
                let name = curveRight == (setup.handedness == .right) ? "右曲（Fade／Slice）" : "左曲（Draw／Hook）"
                out.append(Finding(priority: 62, headline: "桿面與路徑差距大，球會\(curveRight ? "往右" : "往左")彎",
                                   evidence: ["桿面 \(f1(face))°、路徑 \(f1(path))°，桿面相對路徑 \(f2p > 0 ? "+" : "")\(f1(f2p))°，球路偏\(name)。"],
                                   drill: curveRight
                                       ? "打 10 球，握把稍微加強（左手多看到一個指節），擊球時想像左手背轉向地面讓桿面關閉。"
                                       : "打 10 球，握把稍微減弱，擊球時左手腕保持平直、不要翻腕；收桿時桿面朝向天空。",
                                   retest: "桿面相對路徑在 ±3° 以內。"))
            }
        }
        if driver, let aoa = v[.aoa], aoa < -3 {
            out.append(Finding(priority: 45, headline: "一號木入射角太向下",
                               evidence: ["入射角 \(f1(aoa))°，一號木最好接近 0° 或略向上。"],
                               drill: "球放在左腳跟內側、Tee 插高一點，準備時脊椎稍微往右傾，打 10 球想像往上掃過球。",
                               retest: "入射角回到 -1° 以上。"))
        }
        return out
    }

    private static func dataGaps(_ link: SimLink?) -> [String] {
        let v = link?.values ?? [:]
        var gaps: [String] = []
        if v[.faceAngle] == nil { gaps.append("桿面角") }
        if v[.clubPath] == nil { gaps.append("桿頭路徑") }
        if v[.smash] == nil && !(v[.ballSpeed] != nil && v[.clubSpeed] != nil) { gaps.append("擊球點") }
        return gaps
    }
}

/// 貼到 Claude、ChatGPT、Gemini 等 App 用的提問：不用 API，用自己的訂閱
enum SharePrompt {
    static let instructions = """
    請你當我的高爾夫教練。以下是我用手機錄的一次揮桿：姿勢數據由 App 在手機上算出（2D 單機位，可能有誤差），如果有附圖，是準備、上桿頂點、擊球附近、收桿 4 張關鍵畫格。

    請用繁體中文、直接具體地回答：
    1. 最該先處理的一個問題（一句話）
    2. 判斷依據：引用哪張畫格或哪項數據
    3. 下一組球就能做的練習：球數、動作提示、要注意的感覺
    4. 複測指標：用同樣機位再拍一次時看什麼
    5. 這次資料看不出來的地方；如果畫面有問題需要重拍，說明怎麼拍

    單一機位看不出桿面角、桿頭路徑和擊球點，除非下面有模擬器數據，否則不要猜。
    """

    static let simAsk = """
    請你當我的高爾夫教練。以下是我在模擬器打的一組球、App 用規則算出的初步診斷、我的球具與球友背景。
    請用繁體中文、直接具體地回答：
    1. 最該先處理的問題，依優先順序最多 3 個，每個說明數據依據
    2. 每個問題下一次練習就能做的練習：球數、動作提示、複測看哪個數字
    3. 球具建議：只提我這支桿做得到的調整（看「能怎麼調」），說明什麼情況才調
    4. 暫時不要做的事
    5. 數據不足、看不出來的地方
    """

    static func text(setup: ShotSetup, metrics: SwingMetrics, playbackSpeed: PlaybackSpeed, frameCount: Int,
                     equipment: BagClub?, background: PlayerBackground?, simLink: SimLink?) -> String {
        var context = CoachPrompt.context(setup: setup, metrics: metrics, playbackSpeed: playbackSpeed, frameCount: frameCount,
                                          equipment: equipment, background: background, simLink: simLink)
        context = context
            .replacingOccurrences(of: "以下是 \(frameCount) 張關鍵畫格：", with: "附上 \(frameCount) 張關鍵畫格（依序為準備、上桿頂點、擊球附近、收桿）。")
            .replacingOccurrences(of: "使用者選擇不傳送畫格，請只根據數據判斷，並調低 confidence。", with: "這次沒有附圖，請只根據數據判斷。")
        return instructions + "\n\n" + context
    }
}
