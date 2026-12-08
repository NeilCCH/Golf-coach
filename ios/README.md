# Golf Coach iOS（試作版）

目前可用的功能：

- **即時拍攝**：後鏡頭高速錄影（自動選最高影格率，常見 120／240 fps），一次一球，最長 15 秒
- **上傳影片**：從相簿選影片；已放慢的慢動作影片可指定倍率，讓節奏秒數正確
- **慢動作回放**：0.1×–1× 慢放、逐格前後
- **本機姿勢分析**：Apple Vision 逐格偵測人體關節，找出準備、上桿頂點、擊球、收桿，計算上桿／下桿秒數、節奏比、軀幹角度、頭部與骨盆位移，並提示重拍
- **AI 教練判斷**：把數據和 4 張關鍵畫格送到 Claude（`claude-opus-5-5`），回傳「主要現象、依據、下一組練習、複測指標」

## 在 Mac 上執行

需要 Xcode 16 以上、iOS 17 以上的 iPhone 或 iPad。

```bash
brew install xcodegen
```

```bash
cd ios && xcodegen generate && open GolfCoach.xcodeproj
```

在 Xcode 的 Signing & Capabilities 選自己的 Team，並把 Bundle Identifier 改成自己的（例如 `com.<你的名字>.golfcoach`），接上 iPhone 後按 Run。相機在模擬器上無法使用，請用實機測試。

## AI 教練的 API 金鑰

到 Claude Console（platform.claude.com）建立 API 金鑰，在 App 的「設定」貼上。金鑰只存在手機鑰匙圈。

> 試作版直接從手機呼叫 API，只適合自己使用。公開上架前要改成經由自己的伺服器轉送，不能把金鑰放在 App 裡。

## 隱私

姿勢分析全部在手機本機完成。按「請 AI 教練判斷」時，才會把數據（可選擇附上 4 張縮小畫格）送到 Anthropic。影片本身不會上傳。

## 還沒做的

連續錄影自動切球、手動剪輯單桿、五球選擇與兩球並排、模擬器數據輸入、球路疊線、離線記分。
