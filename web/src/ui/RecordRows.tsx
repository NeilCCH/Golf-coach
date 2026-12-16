import { analyzeSession } from "../sim/diagnose";
import { activeShots, average, type SimSession } from "../sim/types";
import { sourceLabel, type ShotRecord } from "../types";

export const when = (t: number) =>
  new Date(t).toLocaleString("zh-TW", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });

export function SimRow({ session }: { session: SimSession }) {
  const used = activeShots(session);
  const carry = average(used, "carry");
  const first = session.coach?.summary ?? analyzeSession(session).diagnoses[0]?.title;
  return (
    <li class="list-item">
      <a href={`#/sim/${session.id}`} class="list-link">
        <span class="row">
          <strong>{when(session.createdAt)}</strong>
          <small class="muted push">{used.length} 球{carry !== undefined ? `・平均 Carry ${carry.toFixed(0)} 碼` : ""}</small>
        </span>
        <span class={first ? "amber" : "muted"}>{first ?? (used.length ? "數據都在理想範圍附近" : "還沒有數據")}</span>
      </a>
    </li>
  );
}

export function ShotRow({ shot, onDelete }: { shot: ShotRecord; onDelete: (id: string) => void }) {
  return (
    <li class="list-item">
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
}
