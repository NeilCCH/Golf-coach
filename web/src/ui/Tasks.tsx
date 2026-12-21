import { useState } from "preact/hooks";
import { clubDisplayName } from "../clubs";
import {
  attempts, availableMetrics, formatMetric, goalMet, measureDay, METRICS, sameActive, taskFromCoach, taskFromMetric, taskTitle,
  type PracticeTask, type TaskMetric,
} from "../practice/tasks";
import { dayKey, dayLabel, shortDay, type CoachItem } from "../report/daily";
import type { SimSession } from "../sim/types";
import type { ShotRecord } from "../types";
import { ClubArt } from "./ClubArt";

export interface TaskActions {
  tasks: PracticeTask[];
  save: (task: PracticeTask) => Promise<void>;
  remove: (id: string) => Promise<void>;
}

interface Data {
  shots: ShotRecord[];
  simSessions: SimSession[];
}

const TREND_LABEL = { better: "進步", worse: "退步", same: "持平" } as const;

/** 報告裡每一項建議下面的按鈕 */
export function SaveTaskButton({ item, club, day, shots, simSessions, taskActions }: Data & { item: CoachItem; club: string; day: string; taskActions: TaskActions }) {
  const existing = sameActive(taskActions.tasks, club, item.title);
  const [busy, setBusy] = useState(false);
  if (existing) {
    return <a class="rp-task-link no-print" href={`#/tasks/${existing.id}`}>已在練習任務 ›</a>;
  }
  const save = async () => {
    setBusy(true);
    try {
      await taskActions.save(taskFromCoach(item, club, day, shots, simSessions));
    } finally {
      setBusy(false);
    }
  };
  return (
    <button type="button" class="rp-task-btn no-print" onClick={save} disabled={busy}>
      ＋ 存成練習任務
    </button>
  );
}

/** 一個任務的基準與之後每次的複測 */
function Progress({ task, shots, simSessions, limit }: Data & { task: PracticeTask; limit?: number }) {
  const metric = task.metric;
  if (!metric) return <p class="muted small">這項建議沒辦法自動量，練完請手動記一筆結果。</p>;
  const info = METRICS[metric];
  const list = attempts(task, shots, simSessions);
  const shown = limit ? list.slice(-limit) : list;
  const base = task.baseline;
  return (
    <div class="task-progress">
      <p class="task-metric">複測指標：{info.label}（{info.from}）</p>
      <table class="task-table">
        <tbody>
          <tr>
            <th scope="row">基準 {base ? shortDay(base.day) : ""}</th>
            <td class="num">{base ? formatMetric(metric, base.value) : "—"}</td>
            <td class="muted">{base ? base.conditions.join("・") : "存任務當天沒有資料，下次練習會成為第一筆"}</td>
          </tr>
          {shown.map((a) => (
            <tr key={a.day}>
              <th scope="row">{shortDay(a.day)}</th>
              <td class="num">{formatMetric(metric, a.value)}</td>
              <td>
                {a.delta && <span class={`task-trend ${a.trend}`}>{TREND_LABEL[a.trend]} {a.delta}</span>}
                {a.met === true && <span class="task-met">達標</span>}
                {a.differs.length > 0 && <small class="task-differs">條件不同：{a.differs.join("；")}</small>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {list.length === 0 && <p class="muted small">還沒有之後的練習。下次用{clubDisplayName(task.club)}練習（{info.from === "影片" ? "錄影並分析" : "記錄模擬器數據"}），這裡會自動複測。</p>}
    </div>
  );
}

function NoteForm({ task, onSave }: { task: PracticeTask; onSave: (t: PracticeTask) => Promise<void> }) {
  const [text, setText] = useState("");
  const add = async (e: Event) => {
    e.preventDefault();
    const v = text.trim();
    if (!v) return;
    await onSave({ ...task, notes: [...task.notes, { day: dayKey(Date.now()), at: Date.now(), text: v }] });
    setText("");
  };
  return (
    <form class="task-note-form" onSubmit={add}>
      <label class="sr-only" for={`note-${task.id}`}>記錄一筆練習結果</label>
      <input id={`note-${task.id}`} type="text" value={text} placeholder="例如：10 球有 7 球打點在中間" onInput={(e) => setText((e.target as HTMLInputElement).value)} />
      <button type="submit" class="button small" disabled={!text.trim()}>記錄</button>
    </form>
  );
}

function TaskDetail({ task, shots, simSessions, taskActions }: Data & { task: PracticeTask; taskActions: TaskActions }) {
  const [confirm, setConfirm] = useState(false);
  const done = !!task.doneAt;
  const toggleDone = () => taskActions.save({ ...task, doneAt: done ? undefined : Date.now() });
  /** 重新開始：用今天（或最近一次）的數字當新的基準 */
  const restart = async () => {
    const days = [dayKey(Date.now()), ...attempts(task, shots, simSessions).map((a) => a.day).reverse()];
    let baseline = task.baseline;
    if (task.metric) {
      for (const d of days) {
        const m = measureDay(task.metric, d, task.club, shots, simSessions);
        if (m) {
          baseline = { day: d, value: m.value, n: m.n, conditions: m.conditions };
          break;
        }
      }
    }
    await taskActions.save({ ...task, doneAt: undefined, baseline, createdAt: Date.now() });
  };
  return (
    <section class={`card task-card ${done ? "is-done" : ""}`} id={`task-${task.id}`}>
      <div class="task-head">
        <ClubArt club={task.club} size={32} />
        <div class="grow">
          <h2>{task.title}</h2>
          <p class="muted small">{clubDisplayName(task.club)}・{task.source}・{dayLabel(dayKey(task.createdAt))} 開始{done ? `・${dayLabel(dayKey(task.doneAt!))} 完成` : ""}</p>
        </div>
      </div>
      {task.drill.length > 0 && <p class="task-row"><span>練習</span>{task.drill.join("；")}</p>}
      <p class="task-row"><span>每次</span>{task.balls} 球</p>
      {task.target && <p class="task-row"><span>目標</span>{task.target}</p>}
      <Progress task={task} shots={shots} simSessions={simSessions} />
      {task.notes.length > 0 && (
        <ul class="task-notes">
          {task.notes.map((n) => (
            <li key={n.at}><span class="num">{shortDay(n.day)}</span>{n.text}</li>
          ))}
        </ul>
      )}
      {!done && <NoteForm task={task} onSave={taskActions.save} />}
      <div class="task-actions">
        <button type="button" class="button small" onClick={toggleDone}>{done ? "改回進行中" : "完成"}</button>
        <button type="button" class="link" onClick={restart}>重新開始（用最近的數字當基準）</button>
        {confirm ? (
          <>
            <button type="button" class="link danger" onClick={() => taskActions.remove(task.id)}>確定刪除</button>
            <button type="button" class="link" onClick={() => setConfirm(false)}>取消</button>
          </>
        ) : (
          <button type="button" class="link danger" onClick={() => setConfirm(true)}>刪除</button>
        )}
      </div>
    </section>
  );
}

/** 練習任務頁 */
export function TasksPage({ focus, shots, simSessions, taskActions }: Data & { focus?: string; taskActions: TaskActions }) {
  const active = taskActions.tasks.filter((t) => !t.doneAt);
  const done = taskActions.tasks.filter((t) => t.doneAt).sort((a, b) => b.doneAt! - a.doneAt!);
  const [showDone, setShowDone] = useState(false);
  const focused = focus ? taskActions.tasks.find((t) => t.id === focus) : undefined;
  const list = focused ? [focused] : active;
  return (
    <div class="page">
      <header class="header">
        <a class="icon-button" href={focused ? "#/tasks" : "#/"} aria-label={focused ? "全部練習任務" : "回首頁"}>
          <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6" /></svg>
        </a>
        <div class="grow">
          <h1 class="h-small">練習任務</h1>
          <p class="muted small">{active.length} 項進行中{done.length ? `・${done.length} 項完成` : ""}</p>
        </div>
      </header>
      {!focused && active.length === 0 && (
        <section class="card">
          <p class="small">還沒有練習任務。在每日練習報告的建議下面按「存成練習任務」，或在五球練習頁新增。之後同一支桿的練習會自動複測，和存任務那天比較。</p>
        </section>
      )}
      {list.map((t) => <TaskDetail key={t.id} task={t} shots={shots} simSessions={simSessions} taskActions={taskActions} />)}
      {focus && !focused && <p class="muted">找不到這個任務，可能已被刪除。</p>}
      {!focused && done.length > 0 && (
        <>
          <button type="button" class="link" onClick={() => setShowDone(!showDone)}>{showDone ? "收起已完成" : `看已完成（${done.length}）`}</button>
          {showDone && done.map((t) => <TaskDetail key={t.id} task={t} shots={shots} simSessions={simSessions} taskActions={taskActions} />)}
        </>
      )}
    </div>
  );
}

/** 五球練習頁：這支桿進行中的任務、這天的數字，以及新增任務 */
export function ClubTasks({ club, day, shots, simSessions, taskActions }: Data & { club: string; day: string; taskActions: TaskActions }) {
  const active = taskActions.tasks.filter((t) => !t.doneAt && t.club === club);
  const metrics = availableMetrics(day, club, shots, simSessions);
  const [adding, setAdding] = useState(false);
  const [metric, setMetric] = useState<TaskMetric | "">("");
  const add = async () => {
    if (!metric) return;
    await taskActions.save(taskFromMetric(metric, club, day, shots, simSessions));
    setAdding(false);
    setMetric("");
  };
  return (
    <section class="card" aria-label="練習任務">
      <h2>練習任務</h2>
      {active.length === 0 && <p class="muted small">這支桿目前沒有進行中的任務。</p>}
      <ul class="task-mini">
        {active.map((t) => {
          const m = t.metric ? measureDay(t.metric, day, club, shots, simSessions) : undefined;
          const isBase = t.baseline?.day === day;
          const met = t.metric && m ? goalMet(t.metric, m.value, club) : undefined;
          return (
            <li key={t.id}>
              <a href={`#/tasks/${t.id}`}>
                <b>{t.title}</b>
                <span class="small muted">
                  {t.metric && m
                    ? `這天 ${formatMetric(t.metric, m.value)}${isBase ? "（基準）" : t.baseline ? `・基準 ${formatMetric(t.metric, t.baseline.value)}` : ""}${met ? "・達標" : ""}`
                    : t.metric ? "這天沒有可量的資料" : "手動記錄"}
                </span>
              </a>
            </li>
          );
        })}
      </ul>
      {adding ? (
        <div class="task-add">
          <label for="task-metric" class="small">要改善的指標</label>
          <select id="task-metric" value={metric} onChange={(e) => setMetric((e.target as HTMLSelectElement).value as TaskMetric | "")}>
            <option value="">請選擇</option>
            {metrics.map((k) => (
              <option key={k} value={k} disabled={!!sameActive(taskActions.tasks, club, taskTitle(k))}>
                {METRICS[k].label}（這天 {formatMetric(k, measureDay(k, day, club, shots, simSessions)!.value)}）
              </option>
            ))}
          </select>
          <div class="task-actions">
            <button type="button" class="button small" onClick={add} disabled={!metric}>新增，用這天當基準</button>
            <button type="button" class="link" onClick={() => setAdding(false)}>取消</button>
          </div>
        </div>
      ) : (
        metrics.length > 0 && <button type="button" class="link" onClick={() => setAdding(true)}>＋ 新增任務</button>
      )}
    </section>
  );
}
