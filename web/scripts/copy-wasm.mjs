// 把 MediaPipe 的 WASM 檔複製到 public/，讓網站離線時也能載入姿勢模型
import { copyFileSync, mkdirSync } from "node:fs";
const src = "node_modules/@mediapipe/tasks-vision/wasm";
const dest = "public/mediapipe";
mkdirSync(dest, { recursive: true });
for (const f of ["vision_wasm_internal.js", "vision_wasm_internal.wasm"]) {
  copyFileSync(`${src}/${f}`, `${dest}/${f}`);
}
console.log("copied MediaPipe wasm to", dest);
