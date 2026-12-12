import SwiftUI

/// 自填設備數據：其他設備量到的上桿／下桿秒數，比影片準，也用來校正影片
struct DeviceTempoCard: View {
    let shot: ShotRecord
    let videos: [ShotRecord]
    let onSave: (DeviceTempo?) -> Void

    @State private var editing = false
    @State private var back = ""
    @State private var down = ""

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text("自填設備數據").font(.headline)
                Spacer()
                if shot.deviceTempo != nil && !editing {
                    Button("修改") { startEditing() }.font(.subheadline)
                }
            }
            if let saved = shot.deviceTempo, !editing {
                Text(String(format: "上桿 %.2f 秒・下桿 %.2f 秒・節奏 %.1f : 1", saved.backswing, saved.downswing, saved.backswing / saved.downswing))
                    .font(.subheadline)
            } else {
                Text("有其他設備（手錶、揮桿感測器）量到這一球的節奏，可以填在這裡；比影片準，會優先使用。")
                    .font(.caption).foregroundStyle(.secondary)
                HStack {
                    TextField("上桿（秒），例 0.93", text: $back).keyboardType(.decimalPad).textFieldStyle(.roundedBorder)
                    TextField("下桿（秒），例 0.34", text: $down).keyboardType(.decimalPad).textFieldStyle(.roundedBorder)
                }
                HStack {
                    if shot.deviceTempo != nil {
                        Button("清除", role: .destructive) {
                            onSave(nil)
                            back = ""
                            down = ""
                            editing = false
                        }
                        .buttonStyle(.bordered)
                    }
                    Spacer()
                    Button("儲存") {
                        if let b = number(back), let d = number(down) {
                            onSave(DeviceTempo(backswing: b, downswing: d))
                            editing = false
                        }
                    }
                    .buttonStyle(.borderedProminent)
                    .disabled(number(back) == nil || number(down) == nil)
                }
            }
            Text(footer).font(.caption2).foregroundStyle(.secondary)
        }
        .padding()
        .background(Color(.secondarySystemBackground), in: RoundedRectangle(cornerRadius: 14))
    }

    private var footer: String {
        if let o = TempoCorrection.offset(videos) {
            let b = o.backswing >= 0 ? "少算" : "多算"
            let d = o.downswing >= 0 ? "少算" : "多算"
            return "已有 \(o.n) 球對照：影片上桿平均\(b) \(String(format: "%.2f", abs(o.backswing))) 秒、下桿\(d) \(String(format: "%.2f", abs(o.downswing))) 秒，沒有自填的影片會自動校正。"
        }
        return "累積 \(TempoCorrection.minPairs) 球「影片＋設備數據」後，會自動校正其他影片的節奏（目前 \(TempoCorrection.pairCount(videos)) 球）。"
    }

    private func startEditing() {
        if let saved = shot.deviceTempo {
            back = String(format: "%.2f", saved.backswing)
            down = String(format: "%.2f", saved.downswing)
        }
        editing = true
    }

    private func number(_ text: String) -> Double? {
        let t = text.replacingOccurrences(of: ",", with: ".").trimmingCharacters(in: .whitespaces)
        guard let v = Double(t), v > 0, v.isFinite else { return nil }
        return v
    }
}
