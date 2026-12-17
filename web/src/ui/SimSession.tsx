import { DecimalInput } from "./DecimalInput";
import { effectiveTempo } from "../analysis/tempo";
import { useMemo, useRef, useState } from "preact/hooks";
import { CoachError } from "../coach/client";
import { imageFileToJpegBase64, readSimulatorPhotos, requestSimCoach } from "../sim/coach";
import { analyzeSession } from "../sim/diagnose";
import { idealRange, rangeStatus, statusLabel } from "../sim/ranges";
import { buildMarkdownReport } from "../sim/report";
import { SIM_FIELDS, formatValue, withDerived, type SimField, type SimSession as Session, type SimShot } from "../sim/types";
import { bagClubFor, settings } from "../storage/db";
import { playerBackground } from "../profile/background";
import { profileLines } from "../profile/types";
import { clubOptions, handednessLabel, type Handedness, type ShotRecord } from "../types";

interface Props {
  session: Session;
  videoShots: ShotRecord[];
  allSessions: Session[];
  onChange: (session: Session) => Promise<void>;
  onDelete: () => Promise<void>;
}

const SUMMARY_FIELDS: SimField[] = ["carry", "ballSpeed", "smash", "launchV", "spin", "launchH", "spinAxis"];

/** 貼給其他 AI 時放在報告前面的提問 */
const SIM_ASK = `請你當我的高爾夫教練。以下是我在模擬器打的一組球、App 用規則算出的初步診斷、我的球具與球友背景。
請用繁體中文、直接具體地回答：
1. 最該先處理的問題，依優先順序最多 3 個，每個說明數據依據
2. 每個問題下一次練習就能做的練習：球數、動作提示、複測看哪個數字
3. 球具建議：只提我這支桿做得到的調整（看「能怎麼調」），說明什麼情況才調
4. 暫時不要做的事
5. 數據不足、看不出來的地方`;

export function SimSession({ session, videoShots, allSessions, onChange, onDelete }: Props) {
  const photoInput = useRef<HTMLInputElement>(null);
  const [editing, setEditing] = useState<SimShot>();
  const [reading, setReading] = useState(false);
  const [readNotes, setReadNotes] = useState<string>();
  /** 照片上認出的球桿和這個場次記的不一樣時，提示要不要改 */
  const [clubHint, setClubHint] = useState<string>();
  const [coaching, setCoaching] = useState(false);
  const [error, setError] = useState<string>();
  const [copied, setCopied] = useState(false);

  const analysis = useMemo(() => analyzeSession(session), [session]);
  const cs = analysis.averages.clubSpeed;
  /** 數據有變動時，舊的 AI 教練回饋就不再對應，一併清掉 */
  const update = (patch: Partial<Session>) => onChange({ ...session, ...patch, coach: undefined, coachedAt: undefined });

  const readPhotos = async (e: Event) => {
    const input = e.currentTarget as HTMLInputElement;
    const files = Array.from(input.files ?? []);
    input.value = "";
    if (files.length === 0) return;
    setError(undefined);
    setReadNotes(undefined);
    setReading(true);
    try {
      if (!settings.apiKey) {
        await readPhotosLocally(files.slice(0, 6));
        return;
      }
      const images = await Promise.all(files.slice(0, 6).map((f) => imageFileToJpegBase64(f)));
      const { shots, notes } = await readSimulatorPhotos(settings.apiKey, images);
      if (shots.length === 0) {
        setError("照片中找不到模擬器數據，請拍清楚一點或改用手動輸入。");
        return;
      }
      await update({ shots: [...session.shots, ...shots] });
      setReadNotes(`已讀出 ${shots.length} 球。請對照螢幕檢查數字，尤其是左右方向。${notes ? `（${notes}）` : ""}`);
    } catch (err) {
      setError(err instanceof CoachError ? err.message : "讀取照片失敗，請再試一次或改用手動輸入。");
    } finally {
      setReading(false);
    }
  };

  /** 沒有 API Key：用手機本機文字辨識，一張圖一球 */
  const readPhotosLocally = async (files: File[]) => {
    const { readSimPhotoLocally } = await import("../sim/ocr");
    const shots: SimShot[] = [];
    let club: string | undefined;
    for (const file of files) {
      const r = await readSimPhotoLocally(file);
      if (r.found >= 2) shots.push({ id: crypto.randomUUID(), ...r.shot });
      club ??= r.club;
    }
    setClubHint(undefined);
    // 畫面上有顯示球桿：場次還沒有數據就直接改，已經有數據就先問
    let clubPatch: Partial<Session> = {};
    let clubNote = "";
    if (club && club !== session.club) {
      if (session.shots.length === 0) {
        clubPatch = { club, equipment: bagClubFor(club) };
        clubNote = `已依模擬器畫面把球桿改成 ${club}。`;
      } else {
        setClubHint(club);
      }
    }
    if (shots.length === 0) {
      setError("照片中認不出模擬器數字。請正對螢幕、拍清楚一點，或改用手動輸入。");
      return;
    }
    if (shots.length === 1) {
      // 只有一張：直接打開編輯畫面，確認後再存
      if (clubPatch.club) await update(clubPatch);
      setEditing(shots[0]);
      setReadNotes(`${clubNote}已用本機辨識讀出數字，請在下方對照螢幕檢查，沒讀到的欄位可以補上，再按儲存。`);
      return;
    }
    await update({ ...clubPatch, shots: [...session.shots, ...shots] });
    setReadNotes(`${clubNote}已用本機辨識讀出 ${shots.length} 球。請點每一球對照螢幕檢查，尤其是左右方向。`);
  };

  const saveShot = async (shot: SimShot) => {
    const exists = session.shots.some((s) => s.id === shot.id);
    await update({ shots: exists ? session.shots.map((s) => (s.id === shot.id ? shot : s)) : [...session.shots, shot] });
    setEditing(undefined);
  };

  const askCoach = async () => {
    setError(undefined);
    setCoaching(true);
    try {
      const coach = await requestSimCoach(settings.apiKey, session, analysis, playerBackground(allSessions, videoShots));
      await onChange({ ...session, coach, coachedAt: Date.now() });
    } catch (err) {
      setError(err instanceof CoachError ? err.message : "AI 教練暫時無法回應，請稍後再試。");
    } finally {
      setCoaching(false);
    }
  };

  const report = () => buildMarkdownReport(session, analysis, profileLines(settings.profile));
  const copyReport = async () => {
    try {
      await navigator.clipboard.writeText(report());
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setError("無法複製，請改用「分享」或「下載」。");
    }
  };
  const shareReport = async () => {
    const text = report();
    if (navigator.share) {
      await navigator.share({ title: `${session.club} 模擬器數據分析`, text }).catch(() => undefined);
    } else {
      void copyReport();
    }
  };
  const [copiedAsk, setCopiedAsk] = useState(false);
  const askText = () => `${SIM_ASK}\n\n${report()}`;
  const copyAsk = async () => {
    try {
      await navigator.clipboard.writeText(askText());
      setCopiedAsk(true);
      setTimeout(() => setCopiedAsk(false), 2500);
    } catch {
      setError("無法複製，請改用「分享給我的 AI」。");
    }
  };
  const askMyAi = async () => {
    const text = askText();
    await navigator.clipboard.writeText(text).catch(() => undefined);
    if (navigator.share) await navigator.share({ title: `${session.club} 模擬器數據`, text }).catch(() => undefined);
    else setError("提問文字已複製，請貼到你的 AI App。");
  };
  const downloadReport = () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([report()], { type: "text/markdown" }));
    a.download = `golf-sim-${new Date(session.createdAt).toISOString().slice(0, 10)}.md`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  // 影片的節奏優先用自填設備數據，其次是依設備校正後的影片數字
  const tempoVideos = videoShots
    .map((s) => ({ shot: s, tempo: effectiveTempo(s, videoShots) }))
    .filter((v): v is { shot: ShotRecord; tempo: NonNullable<typeof v.tempo> } => !!v.tempo);
  const shotsShown = session.shots.map(withDerived);

  return (
    <div class="page">
      <header class="header">
        <a class="icon-button" href={`#/club/${encodeURIComponent(session.club)}`} aria-label={`返回${session.club}的紀錄`}>
          <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6" /></svg>
        </a>
        <div class="grow">
          <h1 class="h-small">{session.club}・模擬器數據</h1>
          <p class="muted small">{new Date(session.createdAt).toLocaleString("zh-TW", { month: "long", day: "numeric", hour: "2-digit", minute: "2-digit" })}</p>
        </div>
        <button
          type="button"
          class="icon-button"
          aria-label="刪除這個場次"
          onClick={() => confirm("刪除這個場次的所有數據？") && void onDelete()}
        >
          <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" /></svg>
        </button>
      </header>

      <section class="card">
        <div class="grid2">
          <label>
            球桿
            <select
              value={session.club}
              onChange={(e) => void update({ club: e.currentTarget.value, equipment: bagClubFor(e.currentTarget.value) })}
            >
              {clubOptions(session.club).map((c) => <option key={c}>{c}</option>)}
            </select>
          </label>
          <label>
            慣用手
            <select value={session.handedness} onChange={(e) => void update({ handedness: e.currentTarget.value as Handedness })}>
              {(Object.keys(handednessLabel) as Handedness[]).map((h) => <option key={h} value={h}>{handednessLabel[h]}</option>)}
            </select>
          </label>
          <label>
            模擬器／場地
            <input value={session.device} placeholder="例：GolfZon、Trackman" onChange={(e) => void onChange({ ...session, device: e.currentTarget.value })} />
          </label>
          <label>
            備註
            <input value={session.note} placeholder="例：Tee 插高半顆" onChange={(e) => void onChange({ ...session, note: e.currentTarget.value })} />
          </label>
        </div>
        <p class="small equip-line">
          {session.equipment?.head
            ? <>球具：{[session.equipment.head, session.equipment.shaft, session.equipment.shaftWeight !== undefined ? `${session.equipment.shaftWeight} 克` : ""].filter(Boolean).join("・")}</>
            : <span class="muted">球袋裡沒有這支桿的資料</span>}
          {" "}
          {bagClubFor(session.club) && JSON.stringify(bagClubFor(session.club)) !== JSON.stringify(session.equipment) ? (
            <button type="button" class="link small-link" onClick={() => void update({ equipment: bagClubFor(session.club) })}>
              改用球袋目前的配置
            </button>
          ) : (
            <a class="link small-link" href="#/profile">編輯球袋</a>
          )}
        </p>
      </section>

      <section class="card">
        <h2>加入數據</h2>
        <div class="grid2">
          <button type="button" class="button primary" disabled={reading} onClick={() => photoInput.current?.click()}>
            {reading ? (settings.apiKey ? "AI 讀取中…" : "本機辨識中…") : "拍螢幕／選截圖"}
          </button>
          <button type="button" class="button" onClick={() => setEditing({ id: crypto.randomUUID() })}>手動輸入一球</button>
        </div>
        <input ref={photoInput} type="file" accept="image/*" multiple hidden onChange={readPhotos} />
        <p class="muted small">
          {settings.apiKey
            ? "拍模擬器結果畫面，AI 會把數字讀出來；一次可選多張。讀完請對照螢幕檢查，方向統一為 L（左）／R（右）。"
            : "拍模擬器結果畫面或選截圖，手機本機就能讀出數字（不用 API Key；第一次使用要下載約 7 MB 辨識資料）。一張圖算一球，讀完請對照螢幕檢查。"}
        </p>
        {readNotes && <p class="notice small" role="status">{readNotes}</p>}
        {clubHint && clubHint !== session.club && (
          <div class="notice small" role="status">
            模擬器畫面顯示的球桿是 {clubHint}，這個場次記的是 {session.club}。
            <div class="row">
              <button type="button" class="button small-button" onClick={() => { void update({ club: clubHint, equipment: bagClubFor(clubHint) }); setClubHint(undefined); }}>
                改成 {clubHint}
              </button>
              <button type="button" class="button small-button" onClick={() => setClubHint(undefined)}>不用</button>
            </div>
          </div>
        )}
      </section>

      {editing && (
        <ShotEditor
          shot={editing}
          isNew={!session.shots.some((s) => s.id === editing.id)}
          onSave={saveShot}
          onCancel={() => setEditing(undefined)}
        />
      )}

      {session.shots.length > 0 && (
        <section>
          <h2>每一球（{analysis.shots.length} 球列入分析）</h2>
          <ul class="list">
            {shotsShown.map((shot, i) => (
              <li key={shot.id} class={`list-item sim-shot ${shot.excluded ? "is-excluded" : ""}`}>
                <button type="button" class="list-link sim-shot-main" onClick={() => setEditing(session.shots[i])}>
                  <span class="row">
                    <strong>第 {i + 1} 球</strong>
                    {shot.shotType && <small class="muted">{shot.shotType}</small>}
                    {shot.excluded && <small class="amber">不列入</small>}
                  </span>
                  <span class="sim-chips">
                    {SUMMARY_FIELDS.filter((k) => shot[k] !== undefined).map((k) => {
                      const st = rangeStatus(shot[k], idealRange(k, session.club, shot.clubSpeed ?? cs));
                      return (
                        <span key={k} class={`chip chip-${st}`}>
                          {SIM_FIELDS.find((f) => f.key === k)!.label.split(" ")[0]} {formatValue(k, shot[k])}
                        </span>
                      );
                    })}
                  </span>
                </button>
                <button
                  type="button"
                  class="link small-link"
                  onClick={() => void update({ shots: session.shots.map((s) => (s.id === shot.id ? { ...s, excluded: !s.excluded } : s)) })}
                >
                  {shot.excluded ? "列入" : "排除"}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section class="card">
        <h2>揮桿節奏</h2>
        <div class="grid2">
          <label>
            上桿（秒）
            <DecimalInput
              value={session.tempo?.backswing || undefined}
              placeholder="例：0.93"
              onValue={(n) => {
                const backswing = n ?? 0;
                void update({ tempo: backswing > 0 ? { backswing, downswing: session.tempo?.downswing ?? 0, source: "manual" } : undefined });
              }}
            />
          </label>
          <label>
            下桿（秒）
            <DecimalInput
              value={session.tempo?.downswing || undefined}
              placeholder="例：0.34"
              onValue={(n) => {
                const downswing = n ?? 0;
                void update({ tempo: { backswing: session.tempo?.backswing ?? 0, downswing, source: "manual" } });
              }}
            />
          </label>
        </div>
        {session.tempo && session.tempo.backswing > 0 && session.tempo.downswing > 0 && (
          <p class="small">節奏比 {(session.tempo.backswing / session.tempo.downswing).toFixed(2)} : 1（常見約 3 : 1）</p>
        )}
        {tempoVideos.length > 0 && (
          <label>
            從揮桿影片帶入
            <select
              value=""
              onChange={(e) => {
                const v = tempoVideos.find((x) => x.shot.id === e.currentTarget.value);
                if (v) void update({ tempo: { backswing: v.tempo.backswing, downswing: v.tempo.downswing, source: "video" } });
              }}
            >
              <option value="">選一支已分析的影片…</option>
              {tempoVideos.map(({ shot: s, tempo: t }) => (
                <option key={s.id} value={s.id}>
                  {s.setup.club}・{new Date(s.createdAt).toLocaleDateString("zh-TW", { month: "numeric", day: "numeric" })}・
                  {t.backswing.toFixed(2)} / {t.downswing.toFixed(2)} 秒{t.source === "device" ? "（設備）" : t.source === "corrected" ? "（已校正）" : ""}
                </option>
              ))}
            </select>
          </label>
        )}
      </section>

      {analysis.shots.length > 0 && (
        <>
          <section class="card">
            <h2>與理想區間對照{cs !== undefined ? `（桿速 ${cs.toFixed(0)} mph）` : ""}</h2>
            {analysis.ballFlight && <p class="small">球路判定：<strong>{analysis.ballFlight}</strong></p>}
            {analysis.flight.total > 0 && <p class="small muted">{analysis.flight.note}</p>}
            <table class="sim-table">
              <thead>
                <tr><th scope="col">項目</th><th scope="col">平均</th><th scope="col">理想</th><th scope="col">狀態</th></tr>
              </thead>
              <tbody>
                {SIM_FIELDS.map((f) => {
                  const values = analysis.shots.map((s) => s[f.key]).filter((v): v is number => v !== undefined);
                  if (values.length === 0) return null;
                  const avg = values.reduce((a, b) => a + b, 0) / values.length;
                  const range = idealRange(f.key, session.club, cs);
                  const st = rangeStatus(avg, range);
                  return (
                    <tr key={f.key}>
                      <th scope="row">{f.label.split(" ")[0]}</th>
                      <td class="mono">{formatValue(f.key, avg)}</td>
                      <td class="muted">{range?.text ?? "—"}</td>
                      <td><span class={`chip chip-${st}`}>{statusLabel(f.key, st) || "—"}</span></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {!session.club.includes("1 號木") && <p class="muted small">目前一號木有完整的理想區間；其他球桿先比對擊球效率與方向。</p>}
          </section>

          <section class="card">
            <h2>數據診斷</h2>
            {analysis.diagnoses.length === 0 && <p class="muted">數據都在理想範圍附近，沒有明顯問題。</p>}
            <ol class="diagnoses">
              {analysis.diagnoses.map((d) => (
                <li key={d.id} class={`diagnosis severity-${d.severity}`}>
                  <strong>{d.title}</strong>
                  <ul>{d.evidence.map((ev) => <li key={ev}>{ev}</li>)}</ul>
                  {d.advice.length > 0 && (
                    <p class="small"><span class="amber">先做：</span>{d.advice.join("；")}</p>
                  )}
                </li>
              ))}
            </ol>
            {analysis.equipment.length > 0 && (
              <>
                <h2 class="sub-h">球具</h2>
                <ul class="equip">
                  {analysis.equipment.map((q) => (
                    <li key={q.text} class={`equip-${q.kind}`}>
                      <span class="chip">{q.kind === "avoid" ? "避免" : q.kind === "try" ? "可嘗試" : "進階備案"}</span> {q.text}
                    </li>
                  ))}
                </ul>
              </>
            )}
            {!session.equipment?.head && (
              <p class="muted small">到「球友檔案 › 我的球袋」填寫型號、桿身和「能怎麼調」，球具建議會更準。</p>
            )}
          </section>

          <section class="card coach">
            <h2>AI 教練</h2>
            {session.coach ? <SimCoachView session={session} /> : (
              <p class="muted small">把數據、理想區間、上面的診斷、節奏和球具一起交給 AI 教練，給出練習優先順序與球具建議。</p>
            )}
            <div class="grid2">
              <button type="button" class="button primary" onClick={askMyAi}>分享給我的 AI</button>
              <button type="button" class="button" onClick={copyAsk}>{copiedAsk ? "已複製" : "複製提問文字"}</button>
            </div>
            <p class="muted tiny">用你自己的 Claude、ChatGPT 或 Gemini App 問，不用 API Key。上面的診斷是本機規則算的，離線也能看。</p>
            {settings.apiKey ? (
              <button type="button" class="button" disabled={coaching} onClick={askCoach}>
                {coaching ? "AI 教練分析中…" : session.coach ? "在 App 內請 Claude 重新判斷" : "在 App 內請 Claude 判斷"}
              </button>
            ) : (
              <p class="muted tiny">選配：在「設定」填 Claude API Key，就能直接在 App 內判斷並保存結果。</p>
            )}
          </section>

          <section class="card">
            <h2>分析報告</h2>
            <p class="muted small">整理成和你之前與 Gemini 討論相同格式的文件，可以貼給其他 AI 接續討論，或傳到 LINE。</p>
            <div class="grid3">
              <button type="button" class="button" onClick={shareReport}>分享</button>
              <button type="button" class="button" onClick={copyReport}>{copied ? "已複製" : "複製"}</button>
              <button type="button" class="button" onClick={downloadReport}>下載</button>
            </div>
          </section>
        </>
      )}

      {error && (
        <div class="toast" role="alert">
          <span>{error}</span>
          <button type="button" class="link" onClick={() => setError(undefined)}>知道了</button>
        </div>
      )}
    </div>
  );
}

function SimCoachView({ session }: { session: Session }) {
  const c = session.coach!;
  return (
    <div class="coach-body">
      <p><strong>{c.summary}</strong></p>
      {c.diagnoses.map((d) => (
        <div key={d.title} class="small">
          <strong>{d.title}</strong>
          <span class="muted">（把握度：{d.confidence === "high" ? "高" : d.confidence === "medium" ? "中" : "低"}）</span>
          <ul>{d.evidence.map((e) => <li key={e}>{e}</li>)}</ul>
        </div>
      ))}
      <h3 class="sub-h">練習優先順序</h3>
      <ol class="small">
        {c.actions.map((a) => (
          <li key={a.title}>
            <strong>{a.title}</strong>：{a.how}
            <br /><span class="muted">複測：{a.retest}</span>
          </li>
        ))}
      </ol>
      {c.equipment.length > 0 && (
        <>
          <h3 class="sub-h">球具建議</h3>
          <ul class="small">
            {c.equipment.map((q) => <li key={q.advice}><strong>{q.advice}</strong>：{q.reason}<br /><span class="muted">時機：{q.when}</span></li>)}
          </ul>
        </>
      )}
      {c.avoid.length > 0 && (
        <>
          <h3 class="sub-h">暫時避免</h3>
          <ul class="small">{c.avoid.map((a) => <li key={a}>{a}</li>)}</ul>
        </>
      )}
      {c.data_gaps.length > 0 && <p class="muted small">資料不足：{c.data_gaps.join("；")}</p>}
    </div>
  );
}

/** 單球編輯：方向欄位用 L／R 切換，存成「右正左負」 */
export function ShotEditor({ shot, isNew, onSave, onCancel }: { shot: SimShot; isNew: boolean; onSave: (s: SimShot) => void; onCancel: () => void }) {
  const [draft, setDraft] = useState<SimShot>(shot);
  const [sides, setSides] = useState<Partial<Record<SimField, "L" | "R">>>(() =>
    Object.fromEntries(SIM_FIELDS.filter((f) => f.directional).map((f) => [f.key, (shot[f.key] ?? 0) < 0 ? "L" : "R"])),
  );

  const setField = (key: SimField, n: number | undefined, side = sides[key]) => {
    const directional = SIM_FIELDS.find((f) => f.key === key)!.directional;
    const value = n === undefined ? undefined : directional ? Math.abs(n) * (side === "L" ? -1 : 1) : n;
    setDraft((d) => ({ ...d, [key]: value }));
  };

  return (
    <section class="card shot-editor">
      <h2>{isNew ? "新增一球" : "編輯這一球"}</h2>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSave(draft);
        }}
      >
        <div class="grid2">
          {SIM_FIELDS.map((f) => {
            const value = draft[f.key];
            const shown = value === undefined ? undefined : f.directional ? Math.abs(value) : value;
            return (
              <label key={f.key} class={f.directional ? "span2" : undefined}>
                {f.label}{f.unit ? `（${f.unit}）` : ""}
                <span class="row">
                  <DecimalInput value={shown} allowNegative={f.signed} onValue={(n) => setField(f.key, n)} aria-label={f.label} />
                  {f.signed && (
                    <button
                      type="button"
                      class="sign-toggle"
                      aria-label={`${f.label} 正負號`}
                      onClick={() => value !== undefined && setField(f.key, -value)}
                    >
                      ±
                    </button>
                  )}
                  {f.directional && (
                    <span class="seg" role="group" aria-label={`${f.label} 方向`}>
                      {(["L", "R"] as const).map((s) => (
                        <button
                          key={s}
                          type="button"
                          class={sides[f.key] === s ? "is-on" : ""}
                          aria-pressed={sides[f.key] === s}
                          onClick={() => {
                            setSides((x) => ({ ...x, [f.key]: s }));
                            if (value !== undefined) setField(f.key, Math.abs(value), s);
                          }}
                        >
                          {s}
                        </button>
                      ))}
                    </span>
                  )}
                </span>
              </label>
            );
          })}
          <label>
            球路 Shot Type
            <input value={draft.shotType ?? ""} placeholder="例：Pull Fade" onInput={(e) => setDraft((d) => ({ ...d, shotType: e.currentTarget.value || undefined }))} />
          </label>
        </div>
        <div class="grid2">
          <button type="button" class="button" onClick={onCancel}>取消</button>
          <button type="submit" class="button primary">儲存</button>
        </div>
      </form>
    </section>
  );
}
