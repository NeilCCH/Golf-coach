import { useEffect, useState } from "preact/hooks";
import { settings, storageEstimate } from "../storage/db";
import type { ShotRecord } from "../types";
import type { Equipment, SimSession } from "../sim/types";

export function Settings({ shots, simSessions }: { shots: ShotRecord[]; simSessions: SimSession[] }) {
  const [equipment, setEquipment] = useState<Equipment>(settings.equipment);
  const [equipmentSaved, setEquipmentSaved] = useState(false);
  const editEquipment = (patch: Partial<Equipment>) => {
    setEquipment((e) => ({ ...e, ...patch }));
    setEquipmentSaved(false);
  };
  const [apiKey, setApiKey] = useState(settings.apiKey);
  const [saved, setSaved] = useState(false);
  const [sendFrames, setSendFrames] = useState(settings.sendFrames);
  const [usage, setUsage] = useState<string>();

  useEffect(() => {
    storageEstimate().then((e) => {
      if (e) setUsage(`已使用 ${(e.usage / 1e6).toFixed(0)} MB／可用約 ${(e.quota / 1e9).toFixed(1)} GB`);
    });
  }, []);

  const exportRecords = () => {
    const data = JSON.stringify({ exportedAt: new Date().toISOString(), shots, simSessions }, null, 2);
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

      <section class="card">
        <h2>球具配置（1 號木）</h2>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            settings.equipment = equipment;
            setEquipmentSaved(true);
          }}
        >
          <label>
            桿頭
            <input value={equipment.head} placeholder="例：TaylorMade Qi4D 標準版" onInput={(e) => editEquipment({ head: e.currentTarget.value })} />
          </label>
          <div class="grid2">
            <label>
              桿面角度
              <input value={equipment.loft} placeholder="例：10.5°" onInput={(e) => editEquipment({ loft: e.currentTarget.value })} />
            </label>
            <label>
              桿身
              <input value={equipment.shaft} placeholder="例：40-X" onInput={(e) => editEquipment({ shaft: e.currentTarget.value })} />
            </label>
            <label>
              桿身重量（克）
              <input
                type="number" inputMode="numeric" min="20" max="120"
                value={equipment.shaftWeight ?? ""}
                onInput={(e) => {
                  const n = Number(e.currentTarget.value);
                  editEquipment({ shaftWeight: e.currentTarget.value && n > 0 ? n : undefined });
                }}
              />
            </label>
            <label>
              硬度
              <input value={equipment.flex} placeholder="例：X" onInput={(e) => editEquipment({ flex: e.currentTarget.value })} />
            </label>
          </div>
          <label>
            配重／套筒設定
            <input value={equipment.adjustments} placeholder="例：9g×2 後方、4g×2 前方，套筒 STD" onInput={(e) => editEquipment({ adjustments: e.currentTarget.value })} />
          </label>
          <label>
            備註
            <input value={equipment.notes} placeholder="例：可調 4° 套筒" onInput={(e) => editEquipment({ notes: e.currentTarget.value })} />
          </label>
          <button type="submit" class="button primary">儲存球具配置</button>
        </form>
        {equipmentSaved && <p class="muted small" role="status">已儲存。之後新增的模擬器場次會帶入這份配置。</p>}
      </section>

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
          匯出 {shots.length} 筆揮桿、{simSessions.length} 個模擬器場次（JSON）
        </button>
      </section>
    </div>
  );
}
