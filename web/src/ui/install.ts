/** Android Chrome 的安裝視窗：瀏覽器很早就發出事件，先在進入點收起來，首頁再用 */
interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

let deferred: InstallPromptEvent | undefined;
const listeners = new Set<() => void>();

export function listenForInstallPrompt() {
  addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferred = e as InstallPromptEvent;
    listeners.forEach((f) => f());
  });
  addEventListener("appinstalled", () => {
    deferred = undefined;
    listeners.forEach((f) => f());
  });
}

export const canPromptInstall = () => deferred !== undefined;

export function onInstallChange(f: () => void): () => void {
  listeners.add(f);
  return () => listeners.delete(f);
}

/** 跳出安裝視窗；回傳是否安裝 */
export async function promptInstall(): Promise<boolean> {
  const e = deferred;
  if (!e) return false;
  deferred = undefined;
  await e.prompt();
  const { outcome } = await e.userChoice;
  listeners.forEach((f) => f());
  return outcome === "accepted";
}

/** 依裝置給安裝說明 */
export function installHint(ua = navigator.userAgent): string {
  if (/android/i.test(ua)) return "在 Android 上：點 Chrome 右上角「⋮」→「加到主畫面」或「安裝應用程式」，之後從桌面開啟，練習場和球場沒網路也能用。";
  return "在 iPhone 上：點 Safari 的「分享」→「加入主畫面」，之後就像 App 一樣從桌面開啟，練習場沒網路也能用。";
}
