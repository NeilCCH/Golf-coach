import Foundation

/// 把「軀幹長」比例換成大家看得懂的單位。軀幹（骨盆中心到頸部）一般約 50 公分。
enum BodyUnits {
    static let torsoCM = 50.0
    static let torsoMeters = 0.5

    /// 軀幹長比例 → 公分（四捨五入、取絕對值）
    static func cm(_ ratio: Double) -> Int { Int((abs(ratio) * torsoCM).rounded()) }

    /// 頭部位移文字：水平「往畫面右 3 公分」、垂直「下沉 8 公分」
    static func shiftText(x: Double, y: Double?) -> String {
        let h = cm(x) == 0 ? "水平不動" : "往畫面\(x > 0 ? "右" : "左") \(cm(x)) 公分"
        guard let y else { return h }
        let v = cm(y) == 0 ? "高度不變" : "\(y > 0 ? "抬高" : "下沉") \(cm(y)) 公分"
        return "\(h)・\(v)"
    }
}
