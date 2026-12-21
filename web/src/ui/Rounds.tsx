import { useEffect, useState } from "preact/hooks";
import { dayKey, dayLabel } from "../report/daily";
import {
  FAIRWAY_LABEL, holeNumber, isGir, knownCourses, newRound, roundInsights, roundStats, roundText, scoreName, statLines, toParText,
  type Fairway, type HoleScore, type Round,
} from "../round/score";
import { settings } from "../storage/db";

export interface RoundActions {
  rounds: Round[];
  save: (round: Round) => Promise<boolean>;
  remove: (id: string) => Promise<void>;
}

const Back = ({ href, label }: { href: string; label: string }) => (
  <a class="icon-button" href={href} aria-label={label}>
    <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6" /></svg>
  </a>
);

/** 記分列表與開新的一場 */
export function RoundsPage({ roundActions }: { roundActions: RoundActions }) {
  const { rounds } = roundActions;
  const courses = knownCourses(rounds);
  const [course, setCourse] = useState(courses[0] ?? "");
  const [holes, setHoles] = useState<9 | 18>(18);
  const [start, setStart] = useState<1 | 10>(1);
  const [busy, setBusy] = useState(false);
  const full = rounds.filter((r) => r.holes === 18 && roundStats(r).played === 18);
  const best = full.length ? Math.min(...full.map((r) => roundStats(r).strokes)) : undefined;
  const recent = full.slice(0, 5);
  const avg = recent.length ? recent.reduce((a, r) => a + roundStats(r).strokes, 0) / recent.length : undefined;

  const begin = async () => {
    setBusy(true);
    const r = newRound(course, holes, start, rounds);
    if (await roundActions.save(r)) location.hash = `#/round/${r.id}`;
    setBusy(false);
  };

  return (
    <div class="page">
      <header class="header">
        <Back href="#/" label="回首頁" />
        <div class="grow">
          <h1 class="h-small">下場記分</h1>
          <p class="muted small">存在手機裡，球場沒有網路也能記</p>
        </div>
      </header>

      <section class="card">
        <h2>開始新的一場</h2>
        <label class="field">
          <span>球場</span>
          <input type="text" list="course-list" value={course} placeholder="例如：林口球場" onInput={(e) => setCourse((e.target as HTMLInputElement).value)} />
          <datalist id="course-list">
            {courses.map((c) => <option key={c} value={c} />)}
          </datalist>
        </label>
        <fieldset class="choice">
          <legend>洞數</legend>
          <div class="choice-row">
            {([18, 9] as const).map((h) => (
              <button type="button" key={h} class={holes === h ? "is-on" : ""} aria-pressed={holes === h} onClick={() => setHoles(h)}>{h} 洞</button>
            ))}
          </div>
        </fieldset>
        {holes === 9 && (
          <fieldset class="choice">
            <legend>從哪一洞開始</legend>
            <div class="choice-row">
              {([1, 10] as const).map((s) => (
                <button type="button" key={s} class={start === s ? "is-on" : ""} aria-pressed={start === s} onClick={() => setStart(s)}>
                  {s === 1 ? "前九（1～9）" : "後九（10～18）"}
                </button>
              ))}
            </div>
          </fieldset>
        )}
        <p class="muted small">去過的球場會帶入上次的各洞標準桿；新球場先用一般 72 桿配置，記分時可以每洞修改。</p>
        <button type="button" class="button primary" onClick={begin} disabled={busy}>開始記分</button>
      </section>

      {full.length > 0 && (
        <section class="card">
          <h2>我的成績</h2>
          <ul class="evidence">
            <li>18 洞最佳 {best} 桿</li>
            {avg !== undefined && <li>最近 {recent.length} 場平均 {avg.toFixed(1)} 桿</li>}
          </ul>
        </section>
      )}

      {rounds.length > 0 && (
        <section>
          <h2 class="sub-h">紀錄</h2>
          <ul class="round-list">
            {rounds.map((r) => {
              const s = roundStats(r);
              return (
                <li key={r.id}>
                  <a href={`#/round/${r.id}`}>
                    <span class="grow">
                      <b>{r.course || "未命名球場"}</b>
                      <small class="muted">
                        {dayLabel(dayKey(r.createdAt))}・{r.holes} 洞{r.holes === 9 ? (r.startHole === 1 ? "（前九）" : "（後九）") : ""}
                        {!r.finishedAt && s.played < r.holes ? `・打到第 ${s.played} 洞` : ""}
                      </small>
                    </span>
                    {s.played > 0 && (
                      <span class="round-score num">
                        {s.strokes}
                        <small>{toParText(s.toPar)}</small>
                      </span>
                    )}
                  </a>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}

/** 數字加減；還沒填時，按一下先帶入預設值 */
function Stepper({ label, value, start, min, max, onChange, big }: {
  label: string; value?: number; start: number; min: number; max: number; onChange: (v: number | undefined) => void; big?: boolean;
}) {
  const step = (d: number) => {
    // 第一次按「＋」帶入預設值，「−」帶入預設值減一
    const next = value === undefined ? (d > 0 ? start : start - 1) : value + d;
    onChange(Math.max(min, Math.min(max, next)));
  };
  return (
    <div class={`stepper ${big ? "big" : ""}`} role="group" aria-label={label}>
      <span class="stepper-label">{label}</span>
      <div class="stepper-row">
        <button type="button" aria-label={`${label}減一`} onClick={() => step(-1)} disabled={value !== undefined && value <= min}>−</button>
        <output class="num" aria-live="polite">{value ?? "—"}</output>
        <button type="button" aria-label={`${label}加一`} onClick={() => step(1)} disabled={value !== undefined && value >= max}>＋</button>
      </div>
      {value !== undefined && (
        <button type="button" class="link small" onClick={() => onChange(undefined)}>清除</button>
      )}
    </div>
  );
}

/** 記分時讓螢幕保持亮著（瀏覽器支援時） */
function useWakeLock(on: boolean) {
  useEffect(() => {
    const nav = navigator as Navigator & { wakeLock?: { request: (t: "screen") => Promise<{ release: () => Promise<void> }> } };
    if (!on || !nav.wakeLock) return;
    let lock: { release: () => Promise<void> } | undefined;
    let alive = true;
    const acquire = () => {
      if (document.visibilityState !== "visible") return;
      nav.wakeLock!.request("screen").then((l) => {
        if (alive) lock = l;
        else void l.release();
      }, () => undefined);
    };
    acquire();
    document.addEventListener("visibilitychange", acquire);
    return () => {
      alive = false;
      document.removeEventListener("visibilitychange", acquire);
      void lock?.release().catch(() => undefined);
    };
  }, [on]);
}

function ScoreCard({ round, current, onPick }: { round: Round; current: number; onPick: (i: number) => void }) {
  const nines = round.holes === 18 ? [0, 9] : [0];
  return (
    <div class="scorecard">
      {nines.map((from) => {
        const part = round.scores.slice(from, from + 9);
        const total = (f: (h: HoleScore) => number | undefined) => {
          const v = part.map(f);
          return v.every((x) => x === undefined) ? "—" : v.reduce<number>((a, x) => a + (x ?? 0), 0);
        };
        return (
          <table key={from} class="scorecard-table">
            <thead>
              <tr>
                <th scope="row">洞</th>
                {part.map((_, i) => (
                  <th key={i} scope="col" class={from + i === current ? "is-current" : ""}>
                    <button type="button" class="link" onClick={() => onPick(from + i)}>{holeNumber(round, from + i)}</button>
                  </th>
                ))}
                <th scope="col">{round.holes === 18 ? (from === 0 ? "前九" : "後九") : "合計"}</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <th scope="row">標準</th>
                {part.map((h, i) => <td key={i}>{h.par}</td>)}
                <td>{total((h) => h.par)}</td>
              </tr>
              <tr class="strokes">
                <th scope="row">桿數</th>
                {part.map((h, i) => (
                  <td key={i} class={h.strokes === undefined ? "" : h.strokes < h.par ? "under" : h.strokes > h.par + 1 ? "over2" : h.strokes > h.par ? "over" : ""}>
                    {h.strokes ?? ""}
                  </td>
                ))}
                <td>{total((h) => h.strokes)}</td>
              </tr>
              <tr>
                <th scope="row">推桿</th>
                {part.map((h, i) => <td key={i}>{h.putts ?? ""}</td>)}
                <td>{total((h) => h.putts)}</td>
              </tr>
            </tbody>
          </table>
        );
      })}
    </div>
  );
}

/** 一場的記分頁 */
export function RoundPage({ round, roundActions }: { round: Round; roundActions: RoundActions }) {
  const firstOpen = round.scores.findIndex((h) => h.strokes === undefined);
  const [index, setIndex] = useState(round.finishedAt || firstOpen < 0 ? 0 : firstOpen);
  const [view, setView] = useState<"hole" | "card">(round.finishedAt || firstOpen < 0 ? "card" : "hole");
  const [keepAwake, setKeepAwake] = useState(settings.keepAwake);
  const [note, setNote] = useState<string>();
  const [confirmDelete, setConfirmDelete] = useState(false);
  useWakeLock(keepAwake && !round.finishedAt);

  const hole = round.scores[index];
  const stats = roundStats(round);
  const tips = roundInsights(stats);
  const label = dayLabel(dayKey(round.createdAt));

  const setHole = (change: Partial<HoleScore>) => {
    const next: HoleScore = { ...hole, ...change };
    for (const k of Object.keys(change) as (keyof HoleScore)[]) if (change[k] === undefined) delete next[k];
    // 推桿不會比桿數多
    if (next.strokes !== undefined && next.putts !== undefined && next.putts > next.strokes) next.putts = next.strokes;
    if (next.par < 4) delete next.fairway;
    const scores = round.scores.map((h, i) => (i === index ? next : h));
    void roundActions.save({ ...round, scores });
  };

  const share = async () => {
    const text = roundText(round, label);
    if (navigator.share) {
      await navigator.share({ text }).catch(() => undefined);
    } else {
      await navigator.clipboard.writeText(text).then(() => setNote("已複製，可以貼到 Line。"), () => setNote("無法複製。"));
    }
  };
  const copy = () => navigator.clipboard.writeText(roundText(round, label)).then(() => setNote("已複製，可以貼到 Line。"), () => setNote("無法複製。"));

  const toggleAwake = () => {
    settings.keepAwake = !keepAwake;
    setKeepAwake(!keepAwake);
  };

  return (
    <div class="page">
      <header class="header">
        <Back href="#/rounds" label="回記分列表" />
        <div class="grow">
          <h1 class="h-small">{round.course || "未命名球場"}</h1>
          <p class="muted small">{label}・{round.holes} 洞</p>
        </div>
        <div class="round-total num" aria-label="目前成績">
          {stats.played ? stats.strokes : "—"}
          <small>{stats.played ? toParText(stats.toPar) : ""}</small>
        </div>
      </header>

      <div class="choice-row round-tabs">
        <button type="button" class={view === "hole" ? "is-on" : ""} aria-pressed={view === "hole"} onClick={() => setView("hole")}>逐洞記分</button>
        <button type="button" class={view === "card" ? "is-on" : ""} aria-pressed={view === "card"} onClick={() => setView("card")}>記分卡與總結</button>
      </div>

      {view === "hole" ? (
        <>
          <nav class="hole-strip" aria-label="選擇洞">
            {round.scores.map((h, i) => (
              <button type="button" key={i} class={`${i === index ? "is-on" : ""} ${h.strokes !== undefined ? "done" : ""}`} aria-current={i === index} onClick={() => setIndex(i)}>
                <span>{holeNumber(round, i)}</span>
                <b class="num">{h.strokes ?? "·"}</b>
              </button>
            ))}
          </nav>

          <section class="card hole-card" aria-label={`第 ${holeNumber(round, index)} 洞`}>
            <div class="hole-head">
              <h2>第 {holeNumber(round, index)} 洞</h2>
              <div class="choice-row par-row" role="group" aria-label="標準桿">
                {[3, 4, 5].map((p) => (
                  <button type="button" key={p} class={hole.par === p ? "is-on" : ""} aria-pressed={hole.par === p} onClick={() => setHole({ par: p })}>Par {p}</button>
                ))}
              </div>
            </div>

            <Stepper big label="桿數" value={hole.strokes} start={hole.par} min={1} max={15} onChange={(v) => setHole({ strokes: v })} />
            {hole.strokes !== undefined && <p class="hole-name">{scoreName(hole)}{isGir(hole) ? "・標準桿上果嶺" : ""}</p>}

            <div class="hole-grid">
              <Stepper label="推桿" value={hole.putts} start={2} min={0} max={6} onChange={(v) => setHole({ putts: v })} />
              <Stepper label="罰桿" value={hole.penalties} start={1} min={0} max={6} onChange={(v) => setHole({ penalties: v || undefined })} />
            </div>

            {hole.par >= 4 && (
              <div class="fairway" role="group" aria-label="開球落點">
                <span class="stepper-label">開球落點</span>
                <div class="choice-row">
                  {(["left", "hit", "right"] as Fairway[]).map((f) => (
                    <button type="button" key={f} class={hole.fairway === f ? "is-on" : ""} aria-pressed={hole.fairway === f}
                      onClick={() => setHole({ fairway: hole.fairway === f ? undefined : f })}>
                      {f === "hit" ? "球道" : `偏${FAIRWAY_LABEL[f]}`}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </section>

          <div class="hole-nav">
            <button type="button" class="button" onClick={() => setIndex(index - 1)} disabled={index === 0}>‹ 上一洞</button>
            {index < round.holes - 1 ? (
              <button type="button" class="button primary" onClick={() => setIndex(index + 1)}>下一洞 ›</button>
            ) : (
              <button type="button" class="button primary" onClick={() => setView("card")}>看總結</button>
            )}
          </div>

          <label class="toggle small">
            <input type="checkbox" checked={keepAwake} onChange={toggleAwake} />
            記分時螢幕保持亮著
          </label>
        </>
      ) : (
        <>
          <ScoreCard round={round} current={index} onPick={(i) => { setIndex(i); setView("hole"); }} />

          <section class="card">
            <h2>這場總結</h2>
            {stats.played === 0 ? (
              <p class="muted small">還沒有記任何一洞。</p>
            ) : (
              <>
                <p class="round-headline">
                  {stats.played < round.holes ? `已打 ${stats.played} 洞・` : ""}
                  <b class="num">{stats.strokes}</b> 桿（{toParText(stats.toPar)}）
                  {stats.front !== undefined && stats.back !== undefined && `・前九 ${stats.front}・後九 ${stats.back}`}
                </p>
                <ul class="round-dist">
                  {stats.dist.eagle > 0 && <li>老鷹以上 <b>{stats.dist.eagle}</b></li>}
                  <li>小鳥 <b>{stats.dist.birdie}</b></li>
                  <li>標準桿 <b>{stats.dist.par}</b></li>
                  <li>柏忌 <b>{stats.dist.bogey}</b></li>
                  <li>雙柏忌 <b>{stats.dist.double}</b></li>
                  <li>更多 <b>{stats.dist.worse}</b></li>
                </ul>
                <ul class="evidence">
                  {statLines(stats).map((l) => <li key={l}>{l}</li>)}
                </ul>
              </>
            )}
          </section>

          {tips.length > 0 && (
            <section class="card">
              <h2>下次練習</h2>
              {tips.map((t) => (
                <div key={t.title} class="round-tip">
                  <b>{t.title}</b>
                  <p class="small muted">{t.detail}</p>
                  <p class="small">{t.drill}</p>
                </div>
              ))}
            </section>
          )}

          <section class="card">
            <label class="field">
              <span>備註</span>
              <textarea rows={3} value={round.note} placeholder="天氣、同組球友、今天的感覺…" onChange={(e) => void roundActions.save({ ...round, note: (e.target as HTMLTextAreaElement).value })} />
            </label>
          </section>

          <div class="round-actions">
            {!round.finishedAt ? (
              <button type="button" class="button primary" onClick={() => void roundActions.save({ ...round, finishedAt: Date.now() })}>打完了，存成完賽</button>
            ) : (
              <button type="button" class="button" onClick={() => void roundActions.save({ ...round, finishedAt: undefined })}>改回進行中</button>
            )}
            <button type="button" class="button" onClick={share}>分享（Line 等）</button>
            <button type="button" class="button" onClick={copy}>複製文字</button>
          </div>
          {note && <p class="muted small" role="status">{note}</p>}
          <div class="round-actions">
            {confirmDelete ? (
              <>
                <button type="button" class="link danger" onClick={async () => { await roundActions.remove(round.id); location.hash = "#/rounds"; }}>確定刪除這場</button>
                <button type="button" class="link" onClick={() => setConfirmDelete(false)}>取消</button>
              </>
            ) : (
              <button type="button" class="link danger" onClick={() => setConfirmDelete(true)}>刪除這場</button>
            )}
          </div>
        </>
      )}
    </div>
  );
}
