import { useEffect, useRef, useState } from "preact/hooks";
import { clubOptions, GOALS, cameraAngleLabel, handednessLabel } from "../types";
import type { CameraAngle, Handedness, ShotRecord, ShotSetup } from "../types";
import { MAX_RECORDING_SECONDS } from "./Capture";
import { PersonIcon } from "./Profile";
import { settings } from "../storage/db";
import type { SimSession } from "../sim/types";
import { clubDisplayName, clubOrder } from "../clubs";
import { ClubArt } from "./ClubArt";
import { dayKey, dayLabel, practiceDays } from "../report/daily";
import { canPromptInstall, installHint, onInstallChange, promptInstall } from "./install";
import { activeShots } from "../sim/types";

interface Props {
  shots: ShotRecord[];
  simSessions: SimSession[];
  /** 進行中的練習任務數 */
  activeTasks: number;
  onNewSimSession: () => void;
  setup: ShotSetup;
  onSetupChange: (s: ShotSetup) => void;
  onImport: (blob: Blob) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}

const isStandalone = () =>
  matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;

export function Home({ shots, simSessions, activeTasks, onNewSimSession, setup, onSetupChange, onImport, onDelete }: Props) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [importing, setImporting] = useState(false);
  const [showInstall, setShowInstall] = useState(!isStandalone());
  const [installable, setInstallable] = useState(canPromptInstall());
  useEffect(() => onInstallChange(() => setInstallable(canPromptInstall())), []);
  const avatar = settings.avatar;
  const clubs = clubSummary(shots, simSessions);
  const [ask, setAsk] = useState<"capture" | "upload">();

  const confirmSetup = () => {
    const mode = ask;
    setAsk(undefined);
    if (mode === "capture") location.hash = "#/capture";
    else fileInput.current?.click();
  };

  const pickFile = async (e: Event) => {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    setImporting(true);
    try {
      await onImport(file);
    } finally {
      setImporting(false);
    }
  };

  return (
    <div class="page">
      <header class="header">
        <div>
          <p class="muted small">{new Date().toLocaleDateString("zh-TW", { month: "long", day: "numeric", weekday: "long" })}</p>
          <h1>今天練什麼？</h1>
        </div>
        <span class="row">
        <a class={avatar ? "icon-button avatar-button" : "icon-button"} href="#/profile" aria-label="我的球友檔案">
          {avatar ? <img src={avatar} alt="" /> : <PersonIcon />}
        </a>
        <a class="icon-button" href="#/settings" aria-label="設定">
          <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1" /></svg>
        </a>
        </span>
      </header>

      {showInstall && (
        <div class="notice">
          <span>{installable ? "可以把高球教練安裝到手機桌面，之後像 App 一樣開啟，練習場和球場沒網路也能用。" : installHint()}</span>
          {installable && (
            <button type="button" class="link" onClick={() => void promptInstall().then((ok) => ok && setShowInstall(false))}>安裝</button>
          )}
          <button type="button" class="link" onClick={() => setShowInstall(false)}>關閉</button>
        </div>
      )}

      {!settings.profile?.updatedAt && (
        <a class="card-button profile-prompt" href="#/profile">
          <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="4" /><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6" /></svg>
          <span>
            <strong>先建立球友檔案（約 1 分鐘）</strong>
            <small>常見失誤、目標、身體限制和球袋。AI 教練會依你的情況給建議</small>
          </span>
        </a>
      )}

      <button type="button" class="hero" onClick={() => setAsk("capture")}>
        <span class="hero-dot" aria-hidden="true"><span /></span>
        <span>
          <strong>即時拍攝</strong>
          <small>一次一球，最長 {MAX_RECORDING_SECONDS} 秒</small>
        </span>
      </button>

      <button type="button" class="card-button" onClick={() => setAsk("upload")} disabled={importing}>
        <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2" /><circle cx="9" cy="9" r="2" /><path d="M21 15l-5-5L5 21" /></svg>
        <span>
          <strong>{importing ? "匯入中…" : "上傳影片"}</strong>
          <small>從相簿選一支揮桿影片。用內建相機的「慢動作」錄，分析會更準</small>
        </span>
      </button>
      <input ref={fileInput} type="file" accept="video/*" hidden onChange={pickFile} />

      <button type="button" class="card-button" onClick={onNewSimSession}>
        <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="13" rx="2" /><path d="M7 13l3-3 3 2 4-5M8 21h8M12 17v4" /></svg>
        <span>
          <strong>模擬器數據</strong>
          <small>拍下模擬器螢幕或手動輸入，對照理想區間、找出打點與路徑問題</small>
        </span>
      </button>

      {(shots.length > 0 || simSessions.length > 0) && (
        <a class="card-button" href="#/report">
          <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M7 3h7l5 5v13H7z" /><path d="M14 3v5h5M10 13h6M10 17h6" /></svg>
          <span>
            <strong>今日練習報告</strong>
            <small>{todaySummary(shots, simSessions)}</small>
          </span>
        </a>
      )}

      <a class="card-button" href="#/rounds">
        <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 21V3l11 4-11 4" /><path d="M3 21h14" /></svg>
        <span>
          <strong>下場記分</strong>
          <small>9／18 洞逐洞記桿數、推桿與開球落點，沒有網路也能用</small>
        </span>
      </a>

      {activeTasks > 0 && (
        <a class="card-button" href="#/tasks">
          <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6h11M9 12h11M9 18h11" /><path d="M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2" /></svg>
          <span>
            <strong>練習任務（{activeTasks} 項進行中）</strong>
            <small>每次練習自動複測，和存任務那天比較</small>
          </span>
        </a>
      )}

      <section>
        <h2>我的球桿紀錄</h2>
        {clubs.length === 0 ? (
          <p class="muted">還沒有紀錄。先拍一球、上傳影片，或輸入模擬器數據。</p>
        ) : (
          <div class="club-grid">
            {clubs.map(({ club, videos, sims }) => (
              <a key={club} class="club-tile" href={`#/club/${encodeURIComponent(club)}`}>
                <ClubArt club={club} size={84} />
                <strong>{clubDisplayName(club)}</strong>
                <small class="muted">{[videos && `影片 ${videos}`, sims && `模擬器 ${sims}`].filter(Boolean).join("・")}</small>
              </a>
            ))}
          </div>
        )}
      </section>

      {ask && (
        <div class="sheet-backdrop" onClick={(e) => { if (e.target === e.currentTarget) setAsk(undefined); }}>
          <section class="sheet" role="dialog" aria-modal="true" aria-labelledby="setup-title">
            <h2 id="setup-title">這一球的設定</h2>
            <p class="muted small">先確認球桿和機位，分析和教練建議都會用到。下次會記住這次的選擇。</p>
            <SetupFields setup={setup} onChange={onSetupChange} />
            <button type="button" class="button primary" onClick={confirmSetup}>
              {ask === "capture" ? "開始拍攝" : "選擇影片"}
            </button>
            <button type="button" class="link" onClick={() => setAsk(undefined)}>取消</button>
          </section>
        </div>
      )}
    </div>
  );
}

function SetupFields({ setup, onChange }: { setup: ShotSetup; onChange: (s: ShotSetup) => void }) {
  return (
    <div class="grid2">
      <label>
        球桿
        <select value={setup.club} onChange={(e) => onChange({ ...setup, club: e.currentTarget.value })}>
          {clubOptions(setup.club).map((c) => <option key={c}>{c}</option>)}
        </select>
      </label>
      <label>
        慣用手
        <select value={setup.handedness} onChange={(e) => onChange({ ...setup, handedness: e.currentTarget.value as Handedness })}>
          {(Object.keys(handednessLabel) as Handedness[]).map((h) => <option key={h} value={h}>{handednessLabel[h]}</option>)}
        </select>
      </label>
      <label>
        機位
        <select value={setup.cameraAngle} onChange={(e) => onChange({ ...setup, cameraAngle: e.currentTarget.value as CameraAngle })}>
          {(Object.keys(cameraAngleLabel) as CameraAngle[]).map((a) => <option key={a} value={a}>{cameraAngleLabel[a]}</option>)}
        </select>
      </label>
      <label>
        練習目標
        <select value={setup.goal} onChange={(e) => onChange({ ...setup, goal: e.currentTarget.value })}>
          {GOALS.map((g) => <option key={g}>{g}</option>)}
        </select>
      </label>
    </div>
  );
}

/** 有紀錄的球桿，依球袋順序 */
function clubSummary(shots: ShotRecord[], sims: SimSession[]) {
  const map = new Map<string, { club: string; videos: number; sims: number }>();
  const entry = (club: string) => map.get(club) ?? map.set(club, { club, videos: 0, sims: 0 }).get(club)!;
  shots.forEach((s) => entry(s.setup.club).videos++);
  sims.forEach((s) => entry(s.club).sims++);
  return [...map.values()].sort((a, b) => clubOrder(a.club) - clubOrder(b.club));
}

/** 首頁報告入口的說明：今天練了什麼；今天沒練就指向最近一次 */
function todaySummary(shots: ShotRecord[], sims: SimSession[]): string {
  const today = dayKey(Date.now());
  const v = shots.filter((s) => dayKey(s.createdAt) === today).length;
  const m = sims.filter((s) => dayKey(s.createdAt) === today && activeShots(s).length).length;
  if (v || m) return `今天：${[v && `影片 ${v} 支`, m && `模擬器 ${m} 場`].filter(Boolean).join("・")}，一鍵分享到 Line 或存成 PDF`;
  const last = practiceDays(shots, sims)[0];
  return last ? `今天還沒有紀錄，可以看最近一次（${dayLabel(last)}）` : "";
}
