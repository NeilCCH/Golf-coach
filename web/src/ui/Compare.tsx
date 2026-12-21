import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { effectiveTempo } from "../analysis/tempo";
import { clubDisplayName } from "../clubs";
import { playRange,
  ALIGN_LABEL, ALIGN_POINTS, alignedTime, anchorFor, availablePoints, clampTime, compareRows, conditionDiffs, defaultPoint, frameStep,
  playbackRate, scaleOf, syncRange, timeLabel, videoTime, type AlignPoint, type Side,
} from "../practice/compare";
import { practiceBalls } from "../practice/fiveBall";
import { dayKey } from "../report/daily";
import type { SimSession } from "../sim/types";
import { getShotVideo, settings } from "../storage/db";
import type { ShotRecord } from "../types";
import { ensureDuration } from "./videoDuration";
import { when } from "./RecordRows";

interface Props {
  a: ShotRecord;
  b: ShotRecord;
  shots: ShotRecord[];
  simSessions: SimSession[];
}

const RATES = [0.1, 0.25, 0.5, 1];

/** 讀出影片檔並給一個網址；離開畫面時釋放 */
function useVideoUrl(shot: ShotRecord): { url?: string; missing: boolean } {
  const id = shot.id;
  const [url, setUrl] = useState<string>();
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    let made: string | undefined;
    setUrl(undefined);
    setMissing(false);
    void getShotVideo(shot).then((blob) => {
      if (!blob) {
        setMissing(true);
        return;
      }
      made = URL.createObjectURL(blob);
      setUrl(made);
    });
    return () => made && URL.revokeObjectURL(made);
  }, [id]);
  return { url, missing };
}

/** 兩球並排：對齊同一個動作階段，同步播放或逐格看，下面對照數據 */
export function Compare({ a, b, shots, simSessions }: Props) {
  const va = useRef<HTMLVideoElement>(null);
  const vb = useRef<HTMLVideoElement>(null);
  const srcA = useVideoUrl(a);
  const srcB = useVideoUrl(b);
  const [durA, setDurA] = useState<number>();
  const [durB, setDurB] = useState<number>();

  const points = availablePoints(a, b);
  const [point, setPoint] = useState<AlignPoint>(() => defaultPoint(a, b));
  /** 手動對齊時每支影片的對齊點（影片秒數） */
  const [manual, setManual] = useState<{ a: number; b: number }>(() => ({
    a: anchorFor(a, "impact") ?? anchorFor(a, "top") ?? a.clip?.start ?? 0,
    b: anchorFor(b, "impact") ?? anchorFor(b, "top") ?? b.clip?.start ?? 0,
  }));
  const [t, setT] = useState(0);
  const [rate, setRate] = useState(0.25);
  const [playing, setPlaying] = useState(false);

  const anchorA = point === "manual" ? manual.a : anchorFor(a, point) ?? 0;
  const anchorB = point === "manual" ? manual.b : anchorFor(b, point) ?? 0;
  const rangeA = durA !== undefined ? playRange(a, durA) : undefined;
  const rangeB = durB !== undefined ? playRange(b, durB) : undefined;
  const sideA: Side | undefined = rangeA ? { anchor: anchorA, start: rangeA.start, duration: rangeA.end, scale: scaleOf(a) } : undefined;
  const sideB: Side | undefined = rangeB ? { anchor: anchorB, start: rangeB.start, duration: rangeB.end, scale: scaleOf(b) } : undefined;
  const range = sideA && sideB ? syncRange(sideA, sideB) : undefined;
  const step = frameStep(a, b);

  // 讓兩支影片停在對齊時間 t
  const seekBoth = (next: number) => {
    if (!sideA || !sideB || !range) return;
    const tt = clampTime(next, range);
    va.current?.pause();
    vb.current?.pause();
    setPlaying(false);
    if (va.current) va.current.currentTime = videoTime(sideA, tt);
    if (vb.current) vb.current.currentTime = videoTime(sideB, tt);
    setT(tt);
  };

  // 影片長度讀到、或換了對齊點：停在對齊點
  useEffect(() => {
    if (sideA && sideB) seekBoth(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [durA, durB, point, anchorA, anchorB]);

  // 播放時以 A 為主，B 跟著；差太多就把 B 拉回來
  useEffect(() => {
    if (!playing || !sideA || !sideB || !range) return;
    let raf = 0;
    const tick = () => {
      const A = va.current;
      const B = vb.current;
      if (!A || !B) return;
      const now = alignedTime(sideA, A.currentTime);
      if (now >= range.max - 0.001 || A.ended) {
        A.pause();
        B.pause();
        setPlaying(false);
        setT(clampTime(now, range));
        return;
      }
      const want = videoTime(sideB, now);
      if (Math.abs(B.currentTime - want) > 0.08 / sideB.scale) B.currentTime = want;
      setT(now);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing]);

  const togglePlay = () => {
    const A = va.current;
    const B = vb.current;
    if (!A || !B || !sideA || !sideB || !range) return;
    if (playing) {
      A.pause();
      B.pause();
      setPlaying(false);
      return;
    }
    // 已經在尾端就從頭播
    const start = t >= range.max - 0.01 ? range.min : t;
    A.currentTime = videoTime(sideA, start);
    B.currentTime = videoTime(sideB, start);
    A.playbackRate = playbackRate(rate, sideA);
    B.playbackRate = playbackRate(rate, sideB);
    void A.play();
    void B.play();
    setPlaying(true);
  };

  /** 手動對齊：只動其中一支影片 */
  const nudge = (side: "a" | "b", seconds: number) => {
    const shot = side === "a" ? a : b;
    const r = side === "a" ? rangeA : rangeB;
    const videoSeconds = seconds / scaleOf(shot);
    setManual((m) => ({ ...m, [side]: Math.min(r?.end ?? Infinity, Math.max(r?.start ?? 0, m[side] + videoSeconds)) }));
  };

  const ballA = useMemo(() => practiceBalls({ day: dayKey(a.createdAt), club: a.setup.club, shots: [a] }, shots, simSessions, settings.profile?.driverCarry)[0], [a, shots, simSessions]);
  const ballB = useMemo(() => practiceBalls({ day: dayKey(b.createdAt), club: b.setup.club, shots: [b] }, shots, simSessions, settings.profile?.driverCarry)[0], [b, shots, simSessions]);
  const rows = compareRows(
    { shot: a, ball: ballA, tempo: effectiveTempo(a, shots) },
    { shot: b, ball: ballB, tempo: effectiveTempo(b, shots) },
  );
  const diffs = conditionDiffs(a, b);
  const backHref = `#/practice/${dayKey(a.createdAt)}/${encodeURIComponent(a.setup.club)}`;
  const ready = !!range;

  return (
    <div class="page">
      <header class="header">
        <a class="icon-button" href={backHref} aria-label="返回五球練習">
          <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6" /></svg>
        </a>
        <div class="grow">
          <h1 class="h-small">兩球並排・{clubDisplayName(a.setup.club)}</h1>
          <p class="muted small">A {when(a.createdAt)}　B {when(b.createdAt)}</p>
        </div>
      </header>

      {diffs.length > 0 && (
        <p class="issue small" role="status">這兩球的條件不同，比較時要留意：{diffs.join("；")}</p>
      )}

      <div class="cmp-videos">
        {([["A", a, srcA, va, setDurA], ["B", b, srcB, vb, setDurB]] as const).map(([tag, shot, src, ref, setDur]) => (
          <figure key={tag} class="cmp-cell">
            {src.url ? (
              <video
                ref={ref}
                class="cmp-video"
                src={src.url}
                playsInline
                muted
                preload="auto"
                onLoadedMetadata={(e) => void ensureDuration(e.currentTarget).then(setDur)}
              />
            ) : (
              <div class="cmp-video placeholder">{src.missing ? "找不到影片檔" : "載入中…"}</div>
            )}
            <figcaption>
              <span class={`cmp-tag cmp-tag-${tag.toLowerCase()}`}>{tag}</span>
              {when(shot.createdAt)}
            </figcaption>
          </figure>
        ))}
      </div>

      <fieldset class="choice">
        <legend>對齊哪個動作</legend>
        <div class="choice-row">
          {ALIGN_POINTS.map((p) => (
            <button
              type="button"
              key={p}
              class={point === p ? "is-on" : ""}
              aria-pressed={point === p}
              disabled={!points.includes(p)}
              onClick={() => setPoint(p)}
            >
              {ALIGN_LABEL[p]}
            </button>
          ))}
        </div>
        {points.length < ALIGN_POINTS.length && (
          <p class="muted tiny">灰色的階段有一球沒有分析出來，可以改用手動對齊。</p>
        )}
      </fieldset>

      {point === "manual" && (
        <section class="card cmp-manual">
          <p class="small">分別移動 A、B，讓兩邊停在同一個動作（例如上桿頂點），之後就會一起播放。</p>
          {(["a", "b"] as const).map((side) => (
            <div key={side} class="row cmp-nudge">
              <span class={`cmp-tag cmp-tag-${side}`}>{side.toUpperCase()}</span>
              <button type="button" class="button small-button" onClick={() => nudge(side, -0.1)}>−0.1 秒</button>
              <button type="button" class="button small-button" onClick={() => nudge(side, -step)}>−1 格</button>
              <button type="button" class="button small-button" onClick={() => nudge(side, step)}>+1 格</button>
              <button type="button" class="button small-button" onClick={() => nudge(side, 0.1)}>+0.1 秒</button>
            </div>
          ))}
        </section>
      )}

      <section class="cmp-timeline" aria-label="同步播放">
        <input
          type="range"
          aria-label="時間位置"
          min={range?.min ?? 0}
          max={range?.max ?? 0}
          step={step}
          value={t}
          disabled={!ready}
          onInput={(e) => seekBoth(Number(e.currentTarget.value))}
        />
        <p class="small mono cmp-time">{ready ? timeLabel(t, point) : "影片載入中…"}</p>
        <div class="controls cmp-controls">
          <button type="button" class="icon-button" aria-label="上一格" disabled={!ready} onClick={() => seekBoth(t - step)}>
            <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M15 18l-6-6 6-6" /></svg>
          </button>
          <button type="button" class="icon-button primary" aria-label={playing ? "暫停" : "一起播放"} disabled={!ready} onClick={togglePlay}>
            {playing ? (
              <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M6 4h4v16H6zM14 4h4v16h-4z" /></svg>
            ) : (
              <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M7 4l13 8-13 8z" /></svg>
            )}
          </button>
          <button type="button" class="icon-button" aria-label="下一格" disabled={!ready} onClick={() => seekBoth(t + step)}>
            <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M9 6l6 6-6 6" /></svg>
          </button>
        </div>
        <div class="row cmp-sub">
          <button type="button" class="link" disabled={!ready} onClick={() => seekBoth(0)}>回到{point === "manual" ? "對齊點" : ALIGN_LABEL[point]}</button>
          <label class="push inline">
            速度
            <select
              value={String(rate)}
              onChange={(e) => {
                const r = Number(e.currentTarget.value);
                setRate(r);
                if (va.current && sideA) va.current.playbackRate = playbackRate(r, sideA);
                if (vb.current && sideB) vb.current.playbackRate = playbackRate(r, sideB);
              }}
            >
              {RATES.map((r) => <option key={r} value={String(r)}>{r}×</option>)}
            </select>
          </label>
        </div>
        {(scaleOf(a) !== 1 || scaleOf(b) !== 1) && (
          <p class="muted tiny">已放慢的影片會換算成真實時間，兩邊用同樣的真實速度播放。</p>
        )}
      </section>

      {rows.length > 0 && (
        <section class="card" aria-label="數據對照">
          <h2>數據對照</h2>
          <table class="cmp-table">
            <thead>
              <tr><th scope="col"></th><th scope="col"><span class="cmp-tag cmp-tag-a">A</span></th><th scope="col"><span class="cmp-tag cmp-tag-b">B</span></th><th scope="col">B − A</th></tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.label}>
                  <th scope="row">{r.label}</th>
                  <td class="mono">{r.a}</td>
                  <td class="mono">{r.b}</td>
                  <td class="mono muted">{r.diff ?? ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p class="muted tiny">桿頭速度沒有模擬器實測時是影片估計，只當參考。</p>
        </section>
      )}

      <div class="row">
        <a class="button small-button" href={`#/shot/${a.id}`}>看 A 的單球分析</a>
        <a class="button small-button" href={`#/shot/${b.id}`}>看 B 的單球分析</a>
      </div>
    </div>
  );
}
