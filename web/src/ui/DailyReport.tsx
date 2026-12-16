import { useMemo, useState } from "preact/hooks";
import { buildDailyReport, dayKey, dayLabel, distanceLines, practiceDays, reportText } from "../report/daily";
import type { SimSession } from "../sim/types";
import { settings } from "../storage/db";
import type { ShotRecord } from "../types";
import { ClubArt } from "./ClubArt";

interface Props {
  day?: string;
  shots: ShotRecord[];
  simSessions: SimSession[];
}

/** 每日練習報告：一鍵分享到 Line、複製文字或存成 PDF */
export function DailyReport({ day: wanted, shots, simSessions }: Props) {
  const days = practiceDays(shots, simSessions);
  const day = wanted ?? (days.includes(dayKey(Date.now())) ? dayKey(Date.now()) : days[0]);
  const report = useMemo(
    () => (day ? buildDailyReport(day, shots, simSessions, settings.profile?.driverCarry) : undefined),
    [day, shots, simSessions],
  );
  const [note, setNote] = useState<string>();
  const index = day ? days.indexOf(day) : -1;
  const go = (d: string | undefined) => d && (location.hash = `#/report/${d}`);

  const text = () => (report ? reportText(report) : "");
  const share = async () => {
    setNote(undefined);
    if (navigator.share) {
      await navigator.share({ title: `練習報告 ${day}`, text: text() }).catch(() => undefined);
    } else {
      await copy();
    }
  };
  const copy = async () => {
    await navigator.clipboard.writeText(text()).then(
      () => setNote("已複製，可以貼到 Line 或筆記。"),
      () => setNote("無法複製，請改用分享。"),
    );
  };

  return (
    <div class="page report-page">
      <header class="header no-print">
        <a class="icon-button" href="#/" aria-label="返回首頁">
          <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6" /></svg>
        </a>
        <h1 class="h-small grow">練習報告</h1>
      </header>

      {!report ? (
        <p class="muted">還沒有練習紀錄。拍幾球或輸入模擬器數據後，這裡會整理成報告。</p>
      ) : (
        <>
          <div class="row day-nav no-print">
            <button type="button" class="icon-button" aria-label="前一次練習" disabled={index >= days.length - 1} onClick={() => go(days[index + 1])}>
              <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6" /></svg>
            </button>
            <select class="grow" value={day} aria-label="選擇日期" onChange={(e) => go(e.currentTarget.value)}>
              {days.map((d) => <option key={d} value={d}>{dayLabel(d)}{d === dayKey(Date.now()) ? " 今天" : ""}</option>)}
            </select>
            <button type="button" class="icon-button" aria-label="後一次練習" disabled={index <= 0} onClick={() => go(days[index - 1])}>
              <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6" /></svg>
            </button>
          </div>

          <section class="card report">
            <p class="muted small">練習報告</p>
            <h2 class="report-title">{dayLabel(report.day)}</h2>
            <p class="small">
              {[report.videoCount && `揮桿影片 ${report.videoCount} 支`, report.simSessions && `模擬器 ${report.simSessions} 場 ${report.simShots} 球`].filter(Boolean).join("・")}
            </p>

            {report.focus && (
              <div class="report-focus">
                <p class="small amber">今天最該先改</p>
                <strong>{report.focus.title}</strong>
                <small class="muted">{report.clubs.find((c) => c.club === report.focus!.club)?.name}</small>
                {report.focus.how && <p class="small">下次練習：{report.focus.how}</p>}
              </div>
            )}

            {report.clubs.map((c) => (
              <div key={c.club} class="report-club">
                <div class="report-club-head">
                  <ClubArt club={c.club} size={44} />
                  <h3>{c.name}</h3>
                </div>
                {distanceLines(c).map((l) => <p key={l} class="report-distance">{l}</p>)}
                <ul class="small">
                  {c.sim && (
                    <li>
                      模擬器 {c.sim.shots} 球
                      {[
                        c.sim.clubSpeed !== undefined && `桿速 ${c.sim.clubSpeed.toFixed(0)} mph`,
                        c.sim.ballSpeed !== undefined && `球速 ${c.sim.ballSpeed.toFixed(0)} mph`,
                        c.sim.smash !== undefined && `Smash ${c.sim.smash.toFixed(2)}`,
                      ].filter(Boolean).map((t) => `・${t}`).join("")}
                      {c.sim.ballFlight && `・主要球路 ${c.sim.ballFlight}`}
                    </li>
                  )}
                  {c.sim?.issues.length ? <li>模擬器看到的問題：{c.sim.issues.join("；")}</li> : null}
                  {c.video && (
                    <li>
                      揮桿影片 {c.video.count} 支
                      {c.video.tempo
                        ? `・節奏 ${c.video.tempo.ratio.toFixed(1)} : 1（上桿 ${c.video.tempo.backswing.toFixed(2)} 秒／下桿 ${c.video.tempo.downswing.toFixed(2)} 秒，${
                            c.video.tempo.device && c.video.tempo.video
                              ? `自填設備 ${c.video.tempo.device} 支、影片 ${c.video.tempo.video} 支`
                              : c.video.tempo.device ? "自填設備數據" : "影片估計"
                          }）`
                        : "（尚未分析）"}
                    </li>
                  )}
                  {c.video?.headlines.length ? (
                    <li>動作重點：{c.video.headlines.slice(0, 3).map((h) => (h.count > 1 ? `${h.text} ×${h.count}` : h.text)).join("；")}</li>
                  ) : null}
                </ul>
              </div>
            ))}
            <p class="muted small print-only">—— 高球教練 App</p>
          </section>

          <div class="grid2 no-print">
            <button type="button" class="button primary" onClick={share}>分享（Line 等）</button>
            <button type="button" class="button" onClick={copy}>複製文字</button>
          </div>
          <button type="button" class="button no-print" onClick={() => print()}>存成 PDF／列印</button>
          {note && <p class="muted small no-print">{note}</p>}
          <p class="muted small no-print">距離：有模擬器數據時用實測平均；只有影片時用揮速換算的範圍，僅供參考。</p>
        </>
      )}
    </div>
  );
}
