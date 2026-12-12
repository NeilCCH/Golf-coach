import { useEffect, useState } from "preact/hooks";
import { settings, storageEstimate } from "../storage/db";
import type { ShotRecord } from "../types";
import type { SimSession } from "../sim/types";

export function Settings({ shots, simSessions }: { shots: ShotRecord[]; simSessions: SimSession[] }) {
  const [apiKey, setApiKey] = useState(settings.apiKey);
  const [saved, setSaved] = useState(false);
  const [sendFrames, setSendFrames] = useState(settings.sendFrames);
  const [usage, setUsage] = useState<string>();
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    storageEstimate().then((e) => {
      if (e) setUsage(`已使用 ${(e.usage / 1e6).toFixed(0)} MB／可用約 ${(e.quota / 1e9).toFixed(1)} GB`);
    });
  }, []);

  const exportRecords = () => {
    const data = JSON.stringify({ exportedAt: new Date().toISOString(), profile: settings.profile, bag: settings.bag, shots, simSessions }, null, 2);
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([data], { type: "application/json" }));
    a.download = `golf-coach-records-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  return (
    <div class="page">
      <header class="header">
        <a class="icon-button" href="#/" aria-label="返回首頁">
          <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6" /></svg>
        </a>
        <h1 class="h-small grow">設定</h1>
      </header>

      <section class="card">
        <h2>Claude API 金鑰</h2>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            settings.apiKey = apiKey;
            setSaved(true);
          }}
        >
          <label>
            金鑰
            <input
              type="password"
              autocomplete="off"
              placeholder="sk-ant-…"
              value={apiKey}
              onInput={(e) => {
                setApiKey(e.currentTarget.value);
                setSaved(false);
              }}
            />
          </label>
          <button type="submit" class="button primary">儲存金鑰</button>
        </form>
        {saved && <p class="muted small" role="status">已儲存在這支手機的瀏覽器中。</p>}
        <p class="muted small">
          AI 教練透過 Claude API 判斷。請在 Claude Console（platform.claude.com）建立 API 金鑰，費用依使用量計算，每次判斷約新台幣 1–3 元。金鑰只存在這支手機，不要在別人的手機上輸入你的金鑰。
        </p>
      </section>

      <a class="card-button" href="#/profile">
        <span>
          <strong>球友檔案與球袋</strong>
          <small>你的打球習慣、身體限制、每支球桿的配置，以及 App 從數據整理出的特性</small>
        </span>
      </a>

      <section class="card">
        <h2>隱私</h2>
        <label class="toggle">
          <input
            type="checkbox"
            checked={sendFrames}
            onChange={(e) => {
              settings.sendFrames = e.currentTarget.checked;
              setSendFrames(e.currentTarget.checked);
            }}
          />
          傳送關鍵畫格給 AI 教練
        </label>
        <p class="muted small">
          姿勢分析都在手機本機完成。請 AI 教練判斷時，會把分析數據送到 Anthropic；開啟此選項時，另外附上準備、上桿頂點、擊球、收桿 4 張縮小畫格。影片本身不會上傳。
        </p>
      </section>

      <section class="card">
        <h2>資料</h2>
        {usage && <p class="small">{usage}</p>}
        <p class="muted small">紀錄和影片存在這支手機的瀏覽器裡。手機空間不足或刪除網站資料時可能被清除，重要的影片請在揮桿頁按下載備份。</p>
        <button type="button" class="button" onClick={exportRecords} disabled={shots.length + simSessions.length === 0}>
          匯出 {shots.length} 筆揮桿、{simSessions.length} 個模擬器場次與球友檔案（JSON）
        </button>
      </section>

      <section class="card">
        <h2>版本</h2>
        <p class="small mono">{new Date(__BUILD_TIME__).toLocaleString("zh-TW", { hour12: false })}</p>
        <p class="muted small">有新版時會在背景下載並自動重新整理。如果看起來還是舊版，按下面的按鈕，或把 App 完全關掉（從多工畫面滑掉）再打開。</p>
        <button
          type="button"
          class="button"
          disabled={checking}
          onClick={async () => {
            setChecking(true);
            const reg = await navigator.serviceWorker?.getRegistration().catch(() => undefined);
            await reg?.update().catch(() => undefined);
            // 新版下載好後 service worker 會自動接手並重新整理；保險起見再強制重新載入一次
            setTimeout(() => location.reload(), 1500);
          }}
        >
          {checking ? "檢查中…" : "檢查更新並重新載入"}
        </button>
      </section>
    </div>
  );
}
