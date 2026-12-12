import { defineConfig } from "vite";
import preact from "@preact/preset-vite";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  // 部署在 GitHub Pages 子路徑時用 BASE_PATH 指定，例如 /Golf-coach/
  base: process.env.BASE_PATH ?? "/",
  define: {
    // 設定頁顯示的版本時間，方便確認手機上是不是新版
    __BUILD_TIME__: JSON.stringify(new Date().toISOString()),
  },
  plugins: [
    preact(),
    VitePWA({
      registerType: "autoUpdate",
      includeAssets: ["icons/*.png", "mediapipe/*", "models/*"],
      manifest: {
        name: "高球教練",
        short_name: "高球教練",
        description: "拍下揮桿，本機姿勢分析，AI 教練給出下一組練習。",
        lang: "zh-Hant",
        start_url: ".",
        scope: ".",
        display: "standalone",
        orientation: "portrait",
        background_color: "#F5F4F0",
        theme_color: "#24365E",
        icons: [
          { src: "icons/icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "icons/icon-512.png", sizes: "512x512", type: "image/png" },
          { src: "icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
      workbox: {
        globPatterns: ["**/*.{js,css,html,png,svg,wasm,task}"],
        // 文字辨識檔案很大，第一次用到時才下載並快取，不放進安裝包
        globIgnores: ["**/README.md", "ocr/**"],
        runtimeCaching: [
          {
            urlPattern: ({ url }) => url.pathname.includes("/ocr/"),
            handler: "CacheFirst",
            options: { cacheName: "ocr", expiration: { maxEntries: 10 } },
          },
        ],
        maximumFileSizeToCacheInBytes: 30 * 1024 * 1024,
      },
    }),
  ],
});
