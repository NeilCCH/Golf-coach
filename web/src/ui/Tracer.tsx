import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { RefObject } from "preact";
import type { ShotRecord } from "../types";
import {
  contentRect, CURVE_LABELS, defaultTracer, HEIGHT_LABELS, partialPath, simHasFlight, tracerLanding, tracerPoints, tracerProgress,
  type Point, type Tracer, type TracerCurve, type TracerHeight,
} from "../tracer/tracer";

export type TracerMode = "ball" | "land";

interface OverlayProps {
  videoRef: RefObject<HTMLVideoElement | null>;
  shot: ShotRecord;
  tracer: Tracer;
  mode?: TracerMode;
  /** 拖拉中（只改畫面） */
  onDraft: (t: Tracer) => void;
  /** 放開手指（存檔） */
  onCommit: (t: Tracer) => void;
}

/** 疊在影片上的球路線：跟著播放時間從擊球點畫出去；編輯時可以點球、拖落點 */
export function TracerOverlay({ videoRef, shot, tracer, mode, onDraft, onCommit }: OverlayProps) {
  const [rect, setRect] = useState({ x: 0, y: 0, w: 0, h: 0 });
  const [progress, setProgress] = useState(1);
  const dragging = useRef<Tracer | undefined>(undefined);

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    const update = () => setRect(contentRect(v.clientWidth, v.clientHeight, v.videoWidth, v.videoHeight));
    update();
    const ro = new ResizeObserver(update);
    ro.observe(v);
    v.addEventListener("loadedmetadata", update);
    return () => {
      ro.disconnect();
      v.removeEventListener("loadedmetadata", update);
    };
  }, [videoRef.current]);

  useEffect(() => {
    if (mode) {
      setProgress(1);
      return;
    }
    let raf = 0;
    let last = -1;
    const tick = () => {
      const v = videoRef.current;
      if (v) {
        const p = tracerProgress(v.currentTime, shot);
        if (Math.abs(p - last) > 0.002) {
          last = p;
          setProgress(p);
        }
      }
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [mode, shot.metrics?.phases.impact, shot.playbackSpeed]);

  const points = useMemo(() => tracerPoints(tracer, shot), [tracer, shot.setup, shot.simLink]);
  const land = useMemo(() => tracerLanding(tracer, shot), [tracer, shot.setup, shot.simLink]);
  if (!rect.w || !rect.h) return null;

  const shown = partialPath(points, progress);
  const px = (p: Point) => `${(p.x * rect.w).toFixed(1)},${(p.y * rect.h).toFixed(1)}`;
  const line = shown.map(px).join(" ");
  const toPoint = (e: PointerEvent): Point => {
    const box = (e.currentTarget as SVGElement).getBoundingClientRect();
    return {
      x: Math.min(1, Math.max(0, (e.clientX - box.left) / box.width)),
      y: Math.min(1, Math.max(0, (e.clientY - box.top) / box.height)),
    };
  };

  const onDown = (e: PointerEvent) => {
    if (!mode) return;
    e.preventDefault();
    const p = toPoint(e);
    const next = mode === "ball" ? { ...tracer, ball: p } : { ...tracer, land: p };
    dragging.current = next;
    (e.currentTarget as SVGElement).setPointerCapture(e.pointerId);
    onDraft(next);
  };
  const onMove = (e: PointerEvent) => {
    if (!mode || !dragging.current) return;
    const p = toPoint(e);
    const next = mode === "ball" ? { ...dragging.current, ball: p } : { ...dragging.current, land: p };
    dragging.current = next;
    onDraft(next);
  };
  const onUp = () => {
    if (dragging.current) onCommit(dragging.current);
    dragging.current = undefined;
  };

  return (
    <svg
      class={`tracer-overlay${mode ? " editing" : ""}`}
      style={{ left: `${rect.x}px`, top: `${rect.y}px`, width: `${rect.w}px`, height: `${rect.h}px` }}
      viewBox={`0 0 ${rect.w} ${rect.h}`}
      aria-hidden={mode ? undefined : "true"}
      role={mode ? "application" : undefined}
      aria-label={mode === "ball" ? "點一下球的位置" : mode === "land" ? "拖拉球的落點" : undefined}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
    >
      {shown.length > 1 && (
        <>
          <polyline class="tracer-glow" points={line} />
          <polyline class="tracer-line" points={line} />
        </>
      )}
      {(mode || progress > 0) && <circle class="tracer-ball" cx={tracer.ball.x * rect.w} cy={tracer.ball.y * rect.h} r={mode === "ball" ? 9 : 4} />}
      {mode === "land" && <circle class="tracer-handle" cx={land.x * rect.w} cy={land.y * rect.h} r={14} />}
    </svg>
  );
}

interface CardProps {
  shot: ShotRecord;
  tracer?: Tracer;
  mode?: TracerMode;
  onMode: (m: TracerMode | undefined) => void;
  onSave: (t: Tracer | undefined) => void;
}

/** 球路設定：球的位置、球路形狀、高度、落點 */
export function TracerCard({ shot, tracer, mode, onMode, onSave }: CardProps) {
  const sim = simHasFlight(shot.simLink);
  if (!tracer) {
    return (
      <section class="card tracer-card">
        <h2>球路線</h2>
        <p class="muted small">在影片上畫出球飛出去的線，從擊球那一刻開始。</p>
        <button type="button" class="button" onClick={() => {
          onSave(defaultTracer(shot));
          onMode("ball");
        }}>加上球路線</button>
      </section>
    );
  }
  const set = (patch: Partial<Tracer>) => onSave({ ...tracer, ...patch });
  const faceOn = shot.setup.cameraAngle === "faceOn";
  const usingSim = sim && tracer.useSim;
  return (
    <section class="card tracer-card">
      <h2>球路線</h2>
      {mode === "ball" && <p class="notice small" role="status">在影片上點一下球的位置（擊球前那一格最準），可以拖著微調。</p>}
      {mode === "land" && <p class="notice small" role="status">在影片上拖拉紅圈，放到球落下的位置。</p>}
      {sim && (
        <label class="toggle small">
          <input type="checkbox" checked={!!tracer.useSim} onChange={(e) => set({ useSim: e.currentTarget.checked || undefined })} />
          依模擬器數據畫（出球方向、旋轉軸、最高點）
        </label>
      )}
      {!usingSim && (
        <>
          {!faceOn && (
            <div class="tracer-row"><span>球路</span><div class="segmented" role="group" aria-label="球路">
              {(Object.keys(CURVE_LABELS) as TracerCurve[]).map((c) => (
                <button key={c} type="button" class={tracer.curve === c ? "is-on" : ""} aria-pressed={tracer.curve === c}
                  onClick={() => set({ curve: c, land: undefined })}>{CURVE_LABELS[c]}</button>
              ))}
            </div></div>
          )}
          <div class="tracer-row"><span>高度</span><div class="segmented" role="group" aria-label="高度">
            {(["high", "mid", "low"] as TracerHeight[]).map((h) => (
              <button key={h} type="button" class={tracer.height === h ? "is-on" : ""} aria-pressed={tracer.height === h}
                onClick={() => set({ height: h })}>{HEIGHT_LABELS[h]}</button>
            ))}
          </div></div>
        </>
      )}
      {faceOn && <p class="muted small">正面拍攝看不出左右曲，只畫高度；要看左右曲請從後方沿目標線拍。</p>}
      {!shot.metrics?.phases.impact && <p class="muted small">還沒分析出擊球時間，先整條顯示；分析後會從擊球那一刻開始畫。</p>}
      <div class="row wrap tracer-actions">
        <button type="button" class={`button${mode === "ball" ? " primary" : ""}`} onClick={() => onMode(mode === "ball" ? undefined : "ball")}>
          {mode === "ball" ? "完成" : "移動球的位置"}
        </button>
        <button type="button" class={`button${mode === "land" ? " primary" : ""}`} onClick={() => onMode(mode === "land" ? undefined : "land")}>
          {mode === "land" ? "完成" : "拖拉落點"}
        </button>
        {tracer.land && <button type="button" class="button" onClick={() => set({ land: undefined })}>落點自動</button>}
        <button type="button" class="button tracer-remove" onClick={() => {
          onMode(undefined);
          onSave(undefined);
        }}>移除球路線</button>
      </div>
    </section>
  );
}
