import type { ComponentChildren } from "preact";
import { useRef, useState } from "preact/hooks";
import { CLUBS, clubOptions, GOALS, cameraAngleLabel, handednessLabel, sourceLabel } from "../types";
import type { CameraAngle, Handedness, ShotRecord, ShotSetup } from "../types";
import { MAX_RECORDING_SECONDS } from "./Capture";
import { PersonIcon } from "./Profile";
import { settings } from "../storage/db";
import { analyzeSession } from "../sim/diagnose";
import { activeShots, average, type SimSession } from "../sim/types";

interface Props {
  shots: ShotRecord[];
  simSessions: SimSession[];
  onNewSimSession: () => void;
  setup: ShotSetup;
  onSetupChange: (s: ShotSetup) => void;
  onImport: (blob: Blob) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}

const isStandalone = () =>
  matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;

export function Home({ shots, simSessions, onNewSimSession, setup, onSetupChange, onImport, onDelete }: Props) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [importing, setImporting] = useState(false);
  const [showInstall, setShowInstall] = useState(!isStandalone());
  const avatar = settings.avatar;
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

  const renderSim = (session: SimSession) => {
    const used = activeShots(session);
    const carry = average(used, "carry");
    const first = session.coach?.summary ?? analyzeSession(session).diagnoses[0]?.title;
    return (
      <li key={session.id} class="list-item">
        <a href={`#/sim/${session.id}`} class="list-link">
          <span class="row">
            <strong>{when(session.createdAt)}</strong>
            <small class="muted push">{used.length} 球{carry !== undefined ? `・平均 Carry ${carry.toFixed(0)} 碼` : ""}</small>
          </span>
          <span class={first ? "amber" : "muted"}>{first ?? (used.length ? "數據都在理想範圍附近" : "還沒有數據")}</span>
        </a>
      </li>
    );
  };

  const renderShot = (shot: ShotRecord) => (
    <li key={shot.id} class="list-item">
      <a href={`#/shot/${shot.id}`} class="list-link">
        <span class="row">
          <strong>{when(shot.createdAt)}</strong>
          <small class="muted push">{sourceLabel[shot.source]}</small>
        </span>
        <span class={shot.coach ? "amber" : "muted"}>
          {shot.coach?.headline ??
            (shot.metrics?.tempoRatio !== undefined ? `節奏 ${shot.metrics.tempoRatio.toFixed(1)} : 1` : "尚未分析")}
        </span>
      </a>
      <button
        type="button"
        class="icon-button small-icon"
        aria-label="刪除這筆紀錄"
        onClick={() => {
          if (confirm("刪除這筆紀錄和影片？")) void onDelete(shot.id);
        }}
      >
        <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" /></svg>
      </button>
    </li>
  );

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
          <span>在 iPhone 上：點 Safari 的「分享」→「加入主畫面」，之後就像 App 一樣從桌面開啟，練習場沒網路也能用。</span>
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

      <section class="records">
        <h2>紀錄</h2>
        {shots.length === 0 && simSessions.length === 0 && <p class="muted">還沒有紀錄。先拍一球或上傳一支影片。</p>}
        {simSessions.length > 0 && (
          <Group id="sim" title="模擬器" count={`${simSessions.length} 場`}>
            {byClub(simSessions, (s) => s.club).map(([club, list]) => (
              <Group key={club} id={`sim:${club}`} title={club} count={`${list.length} 場`} nested>
                <ul class="list">{list.map(renderSim)}</ul>
              </Group>
            ))}
          </Group>
        )}
        {shots.length > 0 && (
          <Group id="video" title="實際揮桿（影片）" count={`${shots.length} 支`}>
            {byClub(shots, (s) => s.setup.club).map(([club, list]) => (
              <Group key={club} id={`video:${club}`} title={club} count={`${list.length} 支`} nested>
                <ul class="list">{list.map(renderShot)}</ul>
              </Group>
            ))}
          </Group>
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

/** 依球桿分組，照球袋順序（1 號木在前）；清單外的舊名稱放最後 */
function byClub<T>(items: T[], club: (t: T) => string): [string, T[]][] {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const c = club(item);
    groups.set(c, [...(groups.get(c) ?? []), item]);
  }
  const order = (c: string) => (CLUBS.includes(c) ? CLUBS.indexOf(c) : CLUBS.length);
  return [...groups.entries()].sort((a, b) => order(a[0]) - order(b[0]));
}

/** 展開狀態記在這次開啟期間；看完一筆回首頁時，剛才打開的分類還是打開的 */
const openGroups = new Set<string>();

function Group({ id, title, count, nested, children }: {
  id: string; title: string; count: string; nested?: boolean; children: ComponentChildren;
}) {
  return (
    <details
      class={nested ? "group nested" : "group"}
      open={openGroups.has(id)}
      onToggle={(e) => {
        if ((e.currentTarget as HTMLDetailsElement).open) openGroups.add(id);
        else openGroups.delete(id);
      }}
    >
      <summary>
        <strong>{title}</strong>
        <small class="muted push">{count}</small>
        <svg class="chevron" aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6" /></svg>
      </summary>
      <div class="group-body">{children}</div>
    </details>
  );
}

const when = (t: number) => new Date(t).toLocaleString("zh-TW", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
