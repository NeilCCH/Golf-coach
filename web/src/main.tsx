import { render } from "preact";
import { registerSW } from "virtual:pwa-register";
import { App } from "./ui/App";
import { listenForInstallPrompt } from "./ui/install";
import "./ui/styles.css";

// 新版會在背景下載後自動重新整理；App 一直開著時，每 30 分鐘和回到前景時再檢查一次
registerSW({
  immediate: true,
  onRegisteredSW(_url, registration) {
    if (!registration) return;
    const check = () => void registration.update().catch(() => undefined);
    setInterval(check, 30 * 60 * 1000);
    document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && check());
  },
});
listenForInstallPrompt();
render(<App />, document.getElementById("app")!);
