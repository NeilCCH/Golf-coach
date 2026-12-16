import SwiftUI

/// 從準備站姿猜拿的是木桿還是鐵桿。
/// 影片幾乎看不清楚球桿本身，但球桿越長，站得越寬（正面看得到）、手離身體越遠（後方看得到）。
/// 優先用球友自己的影片學：同機位木桿、鐵桿各有 3 支以上，就看這一球比較像哪一邊；
/// 還沒有足夠的影片時，只在站姿非常明顯時用一般球友的經驗值提醒。結果只是提示，不會自動改球桿。
enum ClubGuess {
    enum Kind: String { case wood, hybrid, iron
        var label: String { self == .wood ? "木桿" : self == .hybrid ? "小雞腿" : "鐵桿" }
    }

    struct Guess: Equatable {
        let kind: Kind
        let personal: Bool
        let reason: String
    }

    static let minPerKind = 3
    /// 一般球友：正面腳踝寬÷肩寬，木桿約 1.2–1.4，中短鐵約 0.8–1.0；只在差很多時提醒
    static let genericWoodStance = 1.3
    static let genericIronStance = 0.9

    static func kind(_ club: String) -> Kind {
        if club.contains("小雞腿") || club.contains("混血") || club.range(of: "hybrid", options: .caseInsensitive) != nil { return .hybrid }
        if club.contains("木") || club.range(of: "driver|wood", options: [.regularExpression, .caseInsensitive]) != nil { return .wood }
        return .iron
    }

    private static func feature(_ shot: ShotRecord, _ angle: CameraAngle) -> Double? {
        angle == .faceOn ? shot.metrics?.addressStance : shot.metrics?.addressReach
    }

    static func guess(_ shot: ShotRecord, videos: [ShotRecord]) -> Guess? {
        let angle = shot.setup.cameraAngle
        guard let x = feature(shot, angle) else { return nil }
        let others = videos.filter { $0.id != shot.id && $0.setup.cameraAngle == angle }
        let wood = others.filter { kind($0.setup.club) == .wood }.compactMap { feature($0, angle) }
        let iron = others.filter { kind($0.setup.club) == .iron }.compactMap { feature($0, angle) }
        let what = angle == .faceOn ? "站寬" : "手離身體的距離"

        if wood.count >= minPerKind && iron.count >= minPerKind {
            let mw = wood.reduce(0, +) / Double(wood.count)
            let mi = iron.reduce(0, +) / Double(iron.count)
            let sq = wood.map { ($0 - mw) * ($0 - mw) } + iron.map { ($0 - mi) * ($0 - mi) }
            let sd = max((sq.reduce(0, +) / Double(max(1, sq.count - 2))).squareRoot(), angle == .faceOn ? 0.06 : 0.04)
            // 這位球友木桿和鐵桿的站姿差不多：這個特徵分不出來，就不猜
            guard abs(mw - mi) >= 1.5 * sd else { return nil }
            let mid = (mw + mi) / 2
            guard abs(x - mid) >= 0.5 * sd else { return nil }
            let woodSide = mw > mi ? x > mid : x < mid
            return Guess(kind: woodSide ? .wood : .iron, personal: true,
                         reason: "這一球的\(what)比較接近你 \(woodSide ? wood.count : iron.count) 支\(woodSide ? "木桿" : "鐵桿")影片的平均。")
        }

        // 還沒有自己的數據：只用正面站寬，而且要差很多才提醒
        guard angle == .faceOn else { return nil }
        if x >= genericWoodStance {
            return Guess(kind: .wood, personal: false, reason: String(format: "兩腳站寬約肩寬的 %.1f 倍，一般拿木桿才會站這麼寬。", x))
        }
        if x <= genericIronStance {
            return Guess(kind: .iron, personal: false, reason: String(format: "兩腳站寬約肩寬的 %.1f 倍，比一般拿木桿時窄很多。", x))
        }
        return nil
    }

    /// 猜的結果和記錄的球桿不一樣，才需要提醒；小雞腿介於兩者之間，不提醒
    static func mismatch(_ shot: ShotRecord, videos: [ShotRecord]) -> Guess? {
        if shot.clubChecked == true { return nil }
        let k = kind(shot.setup.club)
        guard k != .hybrid, let g = guess(shot, videos: videos), g.kind != k else { return nil }
        return g
    }
}

/// 站姿看起來和記錄的球桿不一樣時提醒，可以一鍵改或確認沒記錯（nil＝沒記錯）
struct ClubCheckCard: View {
    let shot: ShotRecord
    let videos: [ShotRecord]
    let onResolve: (String?) -> Void
    @EnvironmentObject private var bag: BagStore

    var body: some View {
        if let g = ClubGuess.mismatch(shot, videos: videos) {
            let fromBag = bag.clubs.map(\.club).filter { ClubGuess.kind($0) == g.kind }
            let choices = Array((fromBag.isEmpty ? (g.kind == .wood ? ["1 號木", "3 號木"] : ["7 號鐵", "P 桿"]) : fromBag).prefix(5))
            VStack(alignment: .leading, spacing: 8) {
                Label("球桿記對了嗎？", systemImage: "questionmark.circle").font(.headline).foregroundStyle(Theme.amber)
                Text("準備站姿看起來比較像\(g.kind.label)，這支影片記的是 \(shot.setup.club)。\(g.reason)")
                    .font(.subheadline)
                Text((g.personal ? "依你自己的影片比較。" : "依一般球友的站姿粗估，只在差很多時提醒。") + "球桿記錯會讓桿速、距離估計和教練建議都不準。")
                    .font(.caption).foregroundStyle(.secondary)
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack {
                        ForEach(choices, id: \.self) { c in
                            Button("改成 \(c)") { onResolve(c) }.buttonStyle(.bordered)
                        }
                        Button("沒記錯，是 \(shot.setup.club)") { onResolve(nil) }.buttonStyle(.bordered)
                    }
                }
                .font(.subheadline)
            }
            .padding()
            .background(Color(.secondarySystemBackground), in: RoundedRectangle(cornerRadius: 14))
        }
    }
}
