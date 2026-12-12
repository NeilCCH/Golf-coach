// 把 MediaPipe 與 Tesseract 的 WASM 檔複製到 public/，讓網站離線時也能載入
import { copyFileSync, mkdirSync } from "node:fs";

const mp = "node_modules/@mediapipe/tasks-vision/wasm";
mkdirSync("public/mediapipe", { recursive: true });
for (const f of ["vision_wasm_internal.js", "vision_wasm_internal.wasm"]) {
  copyFileSync(`${mp}/${f}`, `public/mediapipe/${f}`);
}
console.log("copied MediaPipe wasm to public/mediapipe");

// 本機文字辨識（讀模擬器螢幕）：只需要 LSTM 版本的核心與英文資料
mkdirSync("public/ocr/lang", { recursive: true });
copyFileSync("node_modules/tesseract.js/dist/worker.min.js", "public/ocr/worker.min.js");
for (const f of ["tesseract-core-lstm.wasm.js", "tesseract-core-simd-lstm.wasm.js", "tesseract-core-relaxedsimd-lstm.wasm.js"]) {
  copyFileSync(`node_modules/tesseract.js-core/${f}`, `public/ocr/${f}`);
}
copyFileSync("node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz", "public/ocr/lang/eng.traineddata.gz");
console.log("copied Tesseract OCR to public/ocr");
