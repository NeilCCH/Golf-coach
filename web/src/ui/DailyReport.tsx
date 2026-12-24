import { useMemo, useState } from "preact/hooks";
import {
  buildDailyReport,
  carryDelta,
  compareItems,
  dayKey,
  EQUIPMENT_LABEL,
  dayLabel,
  dayParts,
  practiceDays,
  reportText,
  shortDay,
  tempoSource,
  type ClubDay,
  type CoachItem,
  type DailyReport as Report,
} from "../report/daily";
import type { SimSession } from "../sim/types";
import { settings } from "../storage/db";
import type { ShotRecord } from "../types";
import { ClubArt } from "./ClubArt";
import { reportImageFile } from "../report/shareImage";
import { SaveTaskButton, type TaskActions } from "./Tasks";

interface Props {
  day?: string;
  shots: ShotRecord[];
  simSessions: SimSession[];
  taskActions?: TaskActions;
}

/** 報告建議存成任務時要用的資料 */
interface TaskCtx {
  day: string;
  shots: ShotRecord[];
  simSessions: SimSession[];
  taskActions: TaskActions;
}

const n0 = (v?: number) => (v === undefined ? "—" : v.toFixed(0));
const n1 = (v?: number) => (v === undefined ? "—" : v.toFixed(1));
const n2 = (v?: number) => (v === undefined ? "—" : v.toFixed(2));

const Chevron = ({ dir }: { dir: "left" | "right" }) => (
  <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <path d={dir === "left" ? "M15 18l-6-6 6-6" : "M9 6l6 6-6 6"} />
  </svg>
);

/** 每日練習報告：畫面是手機版面，列印／存 PDF 時換成 A4 版面 */
export function DailyReport({ day: wanted, shots, simSessions, taskActions }: Props) {
  const days = practiceDays(shots, simSessions);
  const today = dayKey(Date.now());
  const day = wanted ?? (days.includes(today) ? today : days[0]);
  const report = useMemo(
    () => (day ? buildDailyReport(day, shots, simSessions, settings.profile?.driverCarry) : undefined),
    [day, shots, simSessions],
  );
  const [note, setNote] = useState<string>();
  const index = day ? days.indexOf(day) : -1;
  const go = (d: string | undefined) => d && (location.hash = `#/report/${d}`);

  const text = () => (report ? reportText(report) : "");
  const copy = async () => {
    await navigator.clipboard.writeText(text()).then(
      () => setNote("已複製，可以貼到 Line 或筆記。"),
      () => setNote("無法複製，請改用分享。"),
    );
  };
  /** 分享成圖片：Line 收到的是一張設計好的報告圖，不是一大段文字 */
  const [sharing, setSharing] = useState(false);
  const share = async () => {
    if (!report) return;
    setNote(undefined);
    setSharing(true);
    try {
      const file = await reportImageFile(report);
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: `練習報告 ${day}` }).catch(() => undefined);
      } else {
        // 不能直接分享檔案的瀏覽器：存成圖片，再從相簿或下載傳到 Line
        const url = URL.createObjectURL(file);
        const a = document.createElement("a");
        a.href = url;
        a.download = file.name;
        document.body.append(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10_000);
        setNote("已存成圖片，可以從相簿或下載資料夾傳到 Line。");
      }
    } catch {
      setNote("圖片產生失敗，請改用「複製文字」。");
    } finally {
      setSharing(false);
    }
  };

  if (!report || !day) {
    return (
      <div class="page">
        <header class="header">
          <a class="icon-button" href="#/" aria-label="返回首頁"><Chevron dir="left" /></a>
          <h1 class="h-small grow">練習報告</h1>
        </header>
        <p class="muted">還沒有練習紀錄。拍幾球或輸入模擬器數據後，這裡會整理成報告。</p>
      </div>
    );
  }

  const parts = dayParts(day);
  return (
    <div class="rp-wrap">
      {/* 手機畫面 */}
      <div class="rp no-print">
        <header class="rp-hero">
          <div class="rp-hero-bar">
            <a class="rp-icon" href="#/" aria-label="返回首頁"><Chevron dir="left" /></a>
            <label class="rp-day">
              <span class="sr-only">選擇日期</span>
              <select value={day} onChange={(e) => go(e.currentTarget.value)}>
                {days.map((d) => <option key={d} value={d}>{dayLabel(d)}{d === today ? " 今天" : ""}</option>)}
              </select>
            </label>
            <button type="button" class="rp-icon" aria-label="前一次練習" disabled={index >= days.length - 1} onClick={() => go(days[index + 1])}><Chevron dir="left" /></button>
            <button type="button" class="rp-icon" aria-label="後一次練習" disabled={index <= 0} onClick={() => go(days[index - 1])}><Chevron dir="right" /></button>
          </div>
          <p class="rp-kicker">每日練習報告</p>
          <div class="rp-date">
            <h1 class="num">{parts.big}</h1>
            <span>{parts.sub}</span>
          </div>
          <div class="rp-stats">
            <Stat label="模擬器" value={report.simSessions} unit="場" />
            <Stat label="球數" value={report.simShots} unit="球" />
            <Stat label="影片" value={report.videoCount} unit="支" />
          </div>
        </header>

        <div class="rp-body">
          <Summary lines={report.summary} />
          {report.focus && <Focus report={report} />}
          {report.clubs.map((c) => (
            <ClubCard key={c.club} c={c} day={report.day} ctx={taskActions && { day: report.day, shots, simSessions, taskActions }} />
          ))}
          <Menu report={report} />

          <button type="button" class="button primary rp-share" onClick={share} disabled={sharing}>{sharing ? "產生圖片中…" : "分享圖片（Line 等）"}</button>
          <div class="grid2">
            <button type="button" class="button" onClick={copy}>複製文字</button>
            <button type="button" class="button" onClick={() => print()}>存成 PDF</button>
          </div>
          {note && <p class="muted small">{note}</p>}
          <p class="muted small">Carry 與 Total 以模擬器實測為準；只有影片時，距離由桿頭速度換算，僅供參考。</p>
        </div>
      </div>

      {/* A4 列印／PDF */}
      <PaperReport report={report} />
    </div>
  );
}

function Stat({ label, value, unit }: { label: string; value: number; unit: string }) {
  return (
    <div class="rp-stat">
      <span>{label}</span>
      <b class="num">{value}<small>{unit}</small></b>
    </div>
  );
}

function Focus({ report }: { report: Report }) {
  const f = report.focus!;
  return (
    <section class="rp-focus">
      <p class="rp-focus-kicker">今天最該先改</p>
      <h2>{f.title}</h2>
      <p class="rp-focus-club">{report.clubs.find((c) => c.club === f.club)?.name}</p>
      {f.how && <p>下次練習：{f.how}</p>}
    </section>
  );
}

function Summary({ lines }: { lines: string[] }) {
  return (
    <section class="rp-summary">
      <h2>今日總評</h2>
      {lines.map((l) => <p key={l}>{l}</p>)}
    </section>
  );
}

function Menu({ report }: { report: Report }) {
  if (!report.menu.length) return null;
  return (
    <section class="rp-menu">
      <h2>下次練習菜單</h2>
      <ol>
        {report.menu.map((m) => (
          <li key={m.title}>
            <div class="rp-menu-head"><b>{m.title}</b>{m.balls && <span class="num">{m.balls}</span>}</div>
            <p>{m.detail}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** 跟上次比：變好綠色、變差橘色 */
function Compare({ c }: { c: ClubDay }) {
  const items = compareItems(c);
  if (!items.length || !c.previous) return null;
  return (
    <div class="rp-compare">
      <span class="rp-compare-label">比上次（{shortDay(c.previous.day)}）</span>
      {items.map((it) => (
        <span key={it.label} class={`rp-chip ${it.better === true ? "good" : it.better === false ? "bad" : ""}`}>
          {it.label} <b class="num">{it.text}</b>
          {it.better !== undefined && <span aria-label={it.better ? "變好" : "變差"}>{it.better ? " ▲" : " ▼"}</span>}
        </span>
      ))}
    </div>
  );
}

function Coach({ items, club, ctx }: { items: CoachItem[]; club?: string; ctx?: TaskCtx }) {
  if (!items.length) return null;
  return (
    <div class="rp-coach">
      {items.map((it) => (
        <div key={it.title} class={`rp-coach-item ${it.severity ?? ""}`}>
          <div class="rp-coach-title">
            <b>{it.title}</b>
            <span class="rp-tag">{it.source}{it.count > 1 ? `・${it.count} 次` : ""}</span>
          </div>
          {it.evidence.length > 0 && <p class="rp-coach-row"><span>依據</span>{it.evidence.join("；")}</p>}
          {it.drill.length > 0 && <p class="rp-coach-row"><span>練習</span>{it.drill.join("；")}</p>}
          {it.target && <p class="rp-coach-row target"><span>下次檢查</span>{it.target}</p>}
          {ctx && club && <SaveTaskButton item={it} club={club} day={ctx.day} shots={ctx.shots} simSessions={ctx.simSessions} taskActions={ctx.taskActions} />}
        </div>
      ))}
    </div>
  );
}

function Equipment({ c }: { c: ClubDay }) {
  if (!c.equipment.length) return null;
  return (
    <ul class="rp-equip">
      {c.equipment.map((e) => (
        <li key={e.text}><span class={`rp-equip-kind ${e.kind}`}>{EQUIPMENT_LABEL[e.kind]}</span>{e.text}</li>
      ))}
    </ul>
  );
}

function Delta({ c }: { c: ClubDay }) {
  const d = carryDelta(c);
  if (d === undefined) return null;
  return <span class={`rp-delta num ${d < 0 ? "down" : ""}`}>{d > 0 ? `+${d}` : d} 碼</span>;
}

function TempoBar({ t }: { t: NonNullable<NonNullable<ClubDay["video"]>["tempo"]> }) {
  return (
    <div class="rp-tempo">
      <div class="rp-tempo-bar">
        <div style={{ flex: t.backswing }}>上桿 <b class="num">{t.backswing.toFixed(2)}</b></div>
        <div style={{ flex: t.downswing }}><b class="num">{t.downswing.toFixed(2)}</b></div>
      </div>
      <p class="rp-tempo-note">
        節奏比 <b class="num">{t.ratio.toFixed(1)} : 1</b>（理想約 3 : 1）・{tempoSource(t)}
      </p>
    </div>
  );
}

/** 今天的距離：模擬器實測，沒有就用影片換算範圍 */
function distance(c: ClubDay): { carry: string; total?: string; estimated: boolean } | undefined {
  if (c.sim?.carry !== undefined) return { carry: n0(c.sim.carry), total: c.sim.total !== undefined ? n0(c.sim.total) : undefined, estimated: false };
  const e = c.video?.estimatedCarry;
  if (e) return { carry: `${n0(e.lo)}–${n0(e.hi)}`, estimated: true };
  return undefined;
}

function ClubCard({ c, day, ctx }: { c: ClubDay; day: string; ctx?: TaskCtx }) {
  const dist = distance(c);
  const meta = [c.sim && `模擬器 ${c.sim.shots} 球`, c.video && `影片 ${c.video.count} 支`].filter(Boolean).join("・");
  const showHistory = c.history.carry !== undefined && c.history.shots > (c.sim?.shots ?? 0);
  return (
    <section class="rp-club">
      <div class="rp-club-head">
        <ClubArt club={c.club} size={40} />
        <div class="grow">
          <h2>{c.name}</h2>
          <p>{meta}</p>
        </div>
        <Delta c={c} />
      </div>

      {dist && (
        <div class="rp-dist">
          <div>
            <span>{dist.estimated ? "估計 Carry" : "今天 Carry"}</span>
            <b class="num">{dist.carry}<small>碼</small></b>
            {showHistory && <small>累積平均 {n0(c.history.carry)}</small>}
            {dist.estimated && <small>影片換算，僅供參考</small>}
          </div>
          {dist.total && (
            <div>
              <span>今天 Total</span>
              <b class="num">{dist.total}<small>碼</small></b>
              {showHistory && c.history.total !== undefined && <small>累積平均 {n0(c.history.total)}</small>}
            </div>
          )}
        </div>
      )}

      {c.sim && (
        <div class="rp-nums">
          <div><b class="num">{n1(c.sim.clubSpeed)}</b>桿頭 mph</div>
          <div><b class="num">{n1(c.sim.ballSpeed)}</b>球速 mph</div>
          <div><b class="num">{n2(c.sim.smash)}</b>擊球效率</div>
        </div>
      )}
      {c.sim?.ballFlight && <p class="rp-line">主要球路：{c.sim.ballFlight}</p>}

      {c.video?.tempo ? <TempoBar t={c.video.tempo} /> : c.video && <p class="rp-line">揮桿影片尚未分析</p>}

      <Compare c={c} />
      <Coach items={c.coach} club={c.club} ctx={ctx} />
      <Equipment c={c} />
      {c.video && c.video.count >= 2 && (
        <a class="rp-practice no-print" href={`#/practice/${day}/${encodeURIComponent(c.club)}`}>挑五球細看 ›</a>
      )}
    </section>
  );
}

/** A4 版面（只在列印／存 PDF 時出現） */
function PaperReport({ report }: { report: Report }) {
  const parts = dayParts(report.day);
  return (
    <article class="rpa print-only">
      <header class="rpa-head">
        <div class="rpa-brand">
          <span><b>高球教練</b>DAILY PRACTICE REPORT</span>
          <span class="num">No. {report.day.replaceAll("-", "")}</span>
        </div>
        <div class="rpa-rule" />
        <div class="rpa-title">
          <div>
            <p>今天練了什麼</p>
            <h1>每日練習報告</h1>
          </div>
          <div class="rpa-date">
            <b class="num">{parts.big}</b>
            <span>{parts.sub}</span>
          </div>
        </div>
      </header>

      <section class="rpa-stats">
        <div><span>模擬器</span><b class="num">{report.simSessions}<small>場</small></b></div>
        <div><span>模擬器球數</span><b class="num">{report.simShots}<small>球</small></b></div>
        <div><span>揮桿影片</span><b class="num">{report.videoCount}<small>支</small></b></div>
        <div><span>練習球桿</span><b class="num">{report.clubs.length}<small>支</small></b></div>
      </section>

      <section class="rpa-summary">
        <h2>今日總評</h2>
        {report.summary.map((l) => <p key={l}>{l}</p>)}
      </section>

      {report.focus && (
        <section class="rpa-focus">
          <p>今天最該先改・{report.clubs.find((c) => c.club === report.focus!.club)?.name}</p>
          <h2>{report.focus.title}</h2>
          {report.focus.how && <div>下次練習：{report.focus.how}</div>}
        </section>
      )}

      {report.clubs.map((c) => <PaperClub key={c.club} c={c} />)}

      {report.menu.length > 0 && (
        <section class="rpa-menu">
          <h2>下次練習菜單</h2>
          <ol>
            {report.menu.map((m) => (
              <li key={m.title}>
                <b>{m.title}</b>{m.balls && <span class="num">（{m.balls}）</span>}
                <p>{m.detail}</p>
              </li>
            ))}
          </ol>
        </section>
      )}

      <footer class="rpa-foot">
        <p>Carry 與 Total 以模擬器實測為準；只有影片時，距離由桿頭速度換算，僅供參考。節奏有自填設備數據時以自填為準。</p>
        <b>高球教練</b>
      </footer>
    </article>
  );
}

function PaperClub({ c }: { c: ClubDay }) {
  const dist = distance(c);
  const meta = [c.sim && `模擬器 ${c.sim.sessions} 場・${c.sim.shots} 球`, c.video && `影片 ${c.video.count} 支`].filter(Boolean).join("・");
  const showHistory = c.history.carry !== undefined && c.history.shots > (c.sim?.shots ?? 0);
  const today = c.sim?.carry;
  const hist = showHistory ? c.history.carry : undefined;
  const scale = Math.max(today ?? 0, hist ?? 0) * 1.15 || 1;
  return (
    <section class="rpa-club">
      <div class="rpa-club-head">
        <ClubArt club={c.club} size={56} />
        <div class="grow">
          <h2>{c.name}</h2>
          <p>{meta}</p>
        </div>
        {dist && (
          <div class="rpa-big">
            <div><span>{dist.estimated ? "估計 Carry" : "今天平均 Carry"}</span><b class="num">{dist.carry}<small>碼</small></b></div>
            {dist.total && <div><span>Total</span><b class="num light">{dist.total}<small>碼</small></b></div>}
          </div>
        )}
      </div>

      {today !== undefined && hist !== undefined && (
        <div class="rpa-compare">
          <span>累積平均 {n0(hist)} 碼（{c.history.shots} 球）</span>
          <div class="rpa-track">
            <div class="hist" style={{ width: `${(hist / scale) * 100}%` }} />
            <div class="today" style={{ width: `${(today / scale) * 100}%` }} />
          </div>
          <Delta c={c} />
        </div>
      )}

      <div class="rpa-cols">
        {c.sim && (
          <div>
            <h3>模擬器實測</h3>
            <table class="rpa-table">
              <thead>
                <tr><th scope="col">項目</th><th scope="col">今天</th><th scope="col">累積</th></tr>
              </thead>
              <tbody>
                <tr><th scope="row">桿頭速度 mph</th><td class="num">{n1(c.sim.clubSpeed)}</td><td class="num">{n1(c.history.clubSpeed)}</td></tr>
                <tr><th scope="row">球速 mph</th><td class="num">{n1(c.sim.ballSpeed)}</td><td class="num">{n1(c.history.ballSpeed)}</td></tr>
                <tr><th scope="row">擊球效率</th><td class="num">{n2(c.sim.smash)}</td><td class="num">{n2(c.history.smash)}</td></tr>
                <tr><th scope="row">Carry 最遠最近差</th><td class="num">{c.sim.carrySpread !== undefined ? `${n0(c.sim.carrySpread)} 碼` : "—"}</td><td class="num">—</td></tr>
              </tbody>
            </table>
            {c.sim.ballFlight && <p class="rpa-line">主要球路：{c.sim.ballFlight}</p>}
          </div>
        )}
        {c.video && (
          <div>
            <h3>揮桿節奏</h3>
            {c.video.tempo ? <TempoBar t={c.video.tempo} /> : <p class="rpa-line">揮桿影片尚未分析</p>}
          </div>
        )}
      </div>
      <Compare c={c} />
      {c.coach.length > 0 && (
        <div>
          <h3 class="rpa-h3">教練回饋</h3>
          <Coach items={c.coach} />
        </div>
      )}
      <Equipment c={c} />
    </section>
  );
}
