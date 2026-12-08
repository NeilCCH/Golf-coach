import SwiftUI

struct SettingsView: View {
    @Environment(\.dismiss) private var dismiss
    @AppStorage("sendFramesToCoach") private var sendFrames = true
    @State private var apiKey = KeychainStore.loadAPIKey()
    @State private var saved = false

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    SecureField("sk-ant-…", text: $apiKey)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                    Button("儲存金鑰") {
                        saved = KeychainStore.saveAPIKey(apiKey)
                    }
                    if saved { Text("已儲存在本機鑰匙圈").font(.caption).foregroundStyle(.secondary) }
                } header: {
                    Text("Claude API 金鑰")
                } footer: {
                    Text("AI 教練透過 Claude API 判斷。請在 Claude Console（platform.claude.com）建立 API 金鑰，費用依使用量計算。金鑰只存在這支手機的鑰匙圈。")
                }

                Section {
                    Toggle("傳送關鍵畫格給 AI 教練", isOn: $sendFrames)
                } header: {
                    Text("隱私")
                } footer: {
                    Text("姿勢分析都在手機本機完成。請 AI 教練判斷時，會把分析數據送到 Anthropic；開啟此選項時，另外附上準備、上桿頂點、擊球、收桿 4 張縮小畫格。影片本身不會上傳。")
                }
            }
            .navigationTitle("設定")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("完成") { dismiss() }
                }
            }
        }
    }
}
