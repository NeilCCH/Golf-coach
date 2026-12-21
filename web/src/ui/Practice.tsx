import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { clubDisplayName } from "../clubs";
import {
  findGroup, groupStats, isUsable, loadPick, MAX_PICK, PICK_MODE_LABEL, practiceBalls, randomPick, recommend, replacePick, sampleNote,
  savePick, togglePick, validPicks, type Pick, type PickMode, type PracticeBall,
} from "../practice/fiveBall";
import { dayLabel } from "../report/daily";
import type { SimSession } from "../sim/types";
import { settings } from "../storage/db";
import type { ShotRecord } from "../types";
import { when } from "./RecordRows";
import { ClubTasks, type TaskActions } from "./Tasks";

interface Props {
  day: string;
  club: string;
  shots: ShotRecord[];
  simSessions: SimSession[];
  taskActions: TaskActions;
}

const MODES: PickMode[] = ["recommend", "manual", "random"];

/** 一球的重點數字，一行顯示 */
function ballNumbers(b: PracticeBall): string[] {
  const out: string[] = [];
  if (b.ratio !== undefined) out.push(`節奏 ${b.ratio.toFixed(1)} : 1`);
  if (b.clubSpeed !== undefined) out.push(`${b.speedMeasured ? "桿速" : "估計桿速"} ${b.clubSpeed.toFixed(0)} mph`);
  if (b.carry !== undefined) out.push(`Carry ${b.carry.toFixed(0)} 碼`);
  if (b.launchH !== undefined) out.push(`出球 ${Math.abs(b.launchH).toFixed(1)}° ${b.launchH < 0 ? "L" : b.launchH > 0 ? "R" : ""}`.trim());
  return out;
}

/** 從細看的球中挑兩球並排比較 */
function ComparePicker({ balls }: { balls: PracticeBall[] }) {
  const [a, setA] = useState(balls[0].shot.id);
  const [b, setB] = useState(balls[1].shot.id);
  // 選到的球被換掉時，改回清單裡還有的球
  const ids = balls.map((x) => x.shot.id);
  const idA = ids.includes(a) ? a : ids[0];
  const idB = ids.includes(b) && b !== idA ? b : ids.find((id) => id !== idA)!;
  // 同一組都是同一天，只顯示時間
  const label = (x: PracticeBall, i: number) =>
    `${i + 1}．${new Date(x.shot.createdAt).toLocaleTimeString("zh-TW", { hour: "2-digit", minute: "2-digit" })}`;
  return (
    <section class="card cmp-pick" aria-label="兩球並排">
      <h2>兩球並排</h2>
      <p class="muted small">挑兩球對齊同一個動作，一起慢放或逐格看。</p>
      <div class="grid2">
        <label>
          A
          <select value={idA} onChange={(e) => setA(e.currentTarget.value)}>
            {balls.map((x, i) => <option key={x.shot.id} value={x.shot.id} disabled={x.shot.id === idB}>{label(x, i)}</option>)}
          </select>
        </label>
        <label>
          B
          <select value={idB} onChange={(e) => setB(e.currentTarget.value)}>
            {balls.map((x, i) => <option key={x.shot.id} value={x.shot.id} disabled={x.shot.id === idA}>{label(x, i)}</option>)}
          </select>
        </label>
      </div>
      <a class="button primary" href={`#/compare/${idA}/${idB}`}>並排比較</a>
    </section>
  );
}

/** 每個數字不拆行 */
function Numbers({ b }: { b: PracticeBall }) {
  return (
    <span class="practice-nums small muted mono">
      {ballNumbers(b).map((t) => <span key={t}>{t}</span>)}
    </span>
  );
}

/** 五球練習：從同一天、同一支桿的影片挑最多五球細看，整組數字另外統計 */
export function Practice({ day, club, shots, simSessions, taskActions }: Props) {
  const group = useMemo(() => findGroup(shots, day, club), [shots, day, club]);
  const balls = useMemo(
    () => practiceBalls(group, shots, simSessions, settings.profile?.driverCarry),
    [group, shots, simSessions],
  );
  const usable = balls.filter(isUsable);
  const byId = new Map(balls.map((b) => [b.shot.id, b]));

  const [mode, setMode] = useState<PickMode>("recommend");
  const [picks, setPicks] = useState<Pick[]>([]);
  /** 正在替換哪一球 */
  const [replacing, setReplacing] = useState<string>();

  /** 已經為哪一組載入過選擇；資料還沒讀進來時先不決定，避免推薦到空的清單 */
  const initFor = useRef<string | undefined>(undefined);
  const groupKey = `${day}|${club}`;

  useEffect(() => {
    if (initFor.current !== groupKey) {
      if (group.shots.length === 0) return;
      initFor.current = groupKey;
      // 載入上次的選擇；沒有或已失效就用系統推薦
      const saved = loadPick(day, club);
      const kept = saved ? validPicks(saved.picks, balls) : [];
      if (saved && (kept.length || saved.mode === "manual")) {
        setMode(saved.mode);
        setPicks(kept);
      } else {
        setMode("recommend");
        setPicks(recommend(balls));
      }
      return;
    }
    // 同一組資料變動（例如刪了一球）時，只把失效的球拿掉，保留目前的選擇
    setPicks((p) => validPicks(p, balls));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupKey, balls]);

  const commit = (m: PickMode, p: Pick[]) => {
    setMode(m);
    setPicks(p);
    savePick(day, club, { mode: m, picks: p });
  };

  const chooseMode = (m: PickMode) => {
    if (m === mode) return;
    setReplacing(undefined);
    if (m === "recommend") commit(m, recommend(balls));
    else if (m === "random") commit(m, randomPick(balls));
    else commit(m, picks.map((p) => ({ id: p.id, reasons: [{ text: "你選的球", source: "自己挑選" as const }] })));
  };

  const restart = () => {
    setReplacing(undefined);
    savePick(day, club, undefined);
    setMode("recommend");
    setPicks(recommend(balls));
  };

  // 依打球時間排，回看時比較順
  const picked = picks
    .map((p) => ({ pick: p, ball: byId.get(p.id) }))
    .filter((x): x is { pick: Pick; ball: PracticeBall } => !!x.ball)
    .sort((a, b) => a.ball.shot.createdAt - b.ball.shot.createdAt);
  const notPicked = usable.filter((b) => !picks.some((p) => p.id === b.shot.id));
  const stats = groupStats(balls);

  return (
    <div class="page">
      <header class="header">
        <a class="icon-button" href={`#/club/${encodeURIComponent(club)}`} aria-label="返回這支桿的紀錄">
          <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6" /></svg>
        </a>
        <div class="grow">
          <h1 class="h-small">五球練習・{clubDisplayName(club)}</h1>
          <p class="muted small">{dayLabel(day)}</p>
        </div>
      </header>

      {usable.length === 0 ? (
        <section class="card">
          <p class="small">這組有 {balls.length} 支影片，但都還沒有揮桿分析或模擬器數據。先打開影片完成分析，再回來挑球。</p>
        </section>
      ) : (
        <>
          <fieldset class="choice">
            <legend>挑球方式</legend>
            <div class="choice-row">
              {MODES.map((m) => (
                <button type="button" key={m} class={mode === m ? "is-on" : ""} aria-pressed={mode === m} onClick={() => chooseMode(m)}>
                  {PICK_MODE_LABEL[m]}
                </button>
              ))}
            </div>
          </fieldset>

          <p class="notice small" role="status">{sampleNote(mode, picks, usable.length)}</p>

          <section class="practice-picks" aria-label="這次細看的球">
            <div class="row">
              <h2 class="sub-h">細看的球（{picked.length}／{Math.min(MAX_PICK, usable.length)}）</h2>
              {mode === "random" && (
                <button type="button" class="link push" onClick={() => commit("random", randomPick(balls))}>重抽</button>
              )}
            </div>
            {picked.length === 0 && <p class="muted small">還沒有選球。{mode === "manual" ? "從下方清單勾選最多五球。" : ""}</p>}
            <ol class="practice-list">
              {picked.map(({ pick, ball }, i) => (
                <li key={pick.id} class="card practice-ball">
                  <div class="row">
                    <span class="practice-no">{i + 1}</span>
                    <strong class="grow">{when(ball.shot.createdAt)}</strong>
                    <a class="link small-link" href={`#/shot/${ball.shot.id}`}>預覽</a>
                    {mode !== "manual" ? (
                      <button type="button" class="link small-link" disabled={!notPicked.length} onClick={() => setReplacing(replacing === pick.id ? undefined : pick.id)}>
                        {replacing === pick.id ? "取消" : "替換"}
                      </button>
                    ) : (
                      <button type="button" class="link small-link" onClick={() => commit("manual", togglePick(picks, pick.id))}>移除</button>
                    )}
                  </div>
                  <div class="sim-chips">
                    {pick.reasons.map((r) => (
                      <span key={r.text} class="chip chip-ok" title={r.source}>{r.text}</span>
                    ))}
                    {[...new Set(pick.reasons.map((r) => r.source))].map((src) => (
                      <span key={src} class="chip">{src}</span>
                    ))}
                  </div>
                  {ballNumbers(ball).length > 0 && <Numbers b={ball} />}
                  {replacing === pick.id && (
                    <div class="practice-replace">
                      <p class="small muted">換成哪一球？</p>
                      <ul class="list">
                        {notPicked.map((b) => (
                          <li key={b.shot.id} class="list-item">
                            <button
                              type="button"
                              class="list-link practice-option"
                              onClick={() => {
                                commit(mode, replacePick(picks, pick.id, b.shot.id));
                                setReplacing(undefined);
                              }}
                            >
                              <strong>{when(b.shot.createdAt)}</strong>
                              {ballNumbers(b).length ? <Numbers b={b} /> : <span class="small muted">有揮桿分析</span>}
                            </button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </li>
              ))}
            </ol>
          </section>

          {picked.length >= 2 && <ComparePicker balls={picked.map((x) => x.ball)} />}

          {mode === "manual" && (
            <section aria-label="這組全部的球">
              <h2 class="sub-h">勾選要細看的球（最多 {MAX_PICK} 球）</h2>
              <ul class="list">
                {usable.map((b) => {
                  const on = picks.some((p) => p.id === b.shot.id);
                  const full = !on && picks.length >= MAX_PICK;
                  return (
                    <li key={b.shot.id} class="list-item">
                      <label class={`practice-check${full ? " is-disabled" : ""}`}>
                        <input type="checkbox" checked={on} disabled={full} onChange={() => commit("manual", togglePick(picks, b.shot.id))} />
                        <span class="grow">
                          <strong>{when(b.shot.createdAt)}</strong>
                          <Numbers b={b} />
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          <section class="card" aria-label="整組統計">
            <h2>整組統計</h2>
            <p class="muted small">用這組全部可分析的球計算，不只上面細看的球。</p>
            <ul class="evidence">
              {stats.map((s) => <li key={s}>{s}</li>)}
            </ul>
          </section>

          {picked.length === 1 && (
            <p class="muted small">只有一球時，打開「預覽」看這一球的單球診斷。</p>
          )}

          <button type="button" class="link" onClick={restart}>重新開始（回到系統推薦）</button>
        </>
      )}

      <ClubTasks club={club} day={day} shots={shots} simSessions={simSessions} taskActions={taskActions} />
    </div>
  );
}
