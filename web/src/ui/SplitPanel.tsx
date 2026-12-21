import { useState } from "preact/hooks";
import { analyzeShotVideo } from "../analysis/analyzeShot";
import { extractKeyframes, extractPose } from "../analysis/poseExtractor";
import { findSwings, SPLIT_SAMPLES_PER_SECOND, type SwingCandidate } from "../analysis/swingSplit";
import { playbackTimeScale, videoKey, type ShotRecord, type SwingMetrics } from "../types";

interface Props {
  shot: ShotRecord;
  blob: Blob;
  /** 影片長度（影片秒數） */
  duration: number;
  onSplit: (clips: ShotRecord[]) => Promise<boolean>;
  onAnalyzed: (id: string, metrics: SwingMetrics) => Promise<void>;
}

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/** 用找到的揮桿建立每一球的紀錄 */
export function clipsFor(shot: ShotRecord, swings: SwingCandidate[], newId: () => string = () => crypto.randomUUID()): ShotRecord[] {
  return swings.map((s) => ({
    id: newId(),
    createdAt: shot.createdAt + Math.round(s.start * 1000),
    source: shot.source,
    setup: shot.setup,
    mimeType: shot.mimeType,
    playbackSpeed: shot.playbackSpeed,
    recordedFrameRate: shot.recordedFrameRate,
    clip: { sourceId: videoKey(shot), start: s.start, end: s.end },
  }));
}

/** 長影片自動剪成單球：找揮桿 → 球友勾選 → 切開並逐球分析 */
export function SplitPanel({ shot, blob, duration, onSplit, onAnalyzed }: Props) {
  const [state, setState] = useState<"idle" | "scanning" | "review" | "saving">("idle");
  const [progress, setProgress] = useState(0);
  const [swings, setSwings] = useState<SwingCandidate[]>([]);
  const [thumbs, setThumbs] = useState<string[]>([]);
  const [chosen, setChosen] = useState<boolean[]>([]);
  const [message, setMessage] = useState<string>();
  const scale = playbackTimeScale[shot.playbackSpeed] ?? 1;

  const scan = async () => {
    setState("scanning");
    setMessage(undefined);
    setProgress(0);
    try {
      const fps = Math.min(30, SPLIT_SAMPLES_PER_SECOND / scale);
      const seq = await extractPose(blob, { samplesPerSecond: fps, maxSeconds: Infinity, onProgress: setProgress });
      const found = findSwings(seq.frames, duration, scale);
      if (!found.length) {
        setMessage("沒有找到完整的揮桿。請確認全身入鏡、手機固定，或改成一球一球錄。");
        setState("idle");
        return;
      }
      const jpegs = await extractKeyframes(blob, found.map((s) => s.top), 240).catch(() => [] as string[]);
      setSwings(found);
      setThumbs(jpegs.map((j) => `data:image/jpeg;base64,${j}`));
      setChosen(found.map(() => true));
      setState("review");
    } catch (e) {
      setMessage(e instanceof Error ? `找揮桿失敗：${e.message}` : `找揮桿失敗：${String(e)}`);
      setState("idle");
    }
  };

  const picked = swings.filter((_, k) => chosen[k]);

  const split = async () => {
    if (!picked.length) return;
    setState("saving");
    const clips = clipsFor(shot, picked);
    if (!(await onSplit(clips))) {
      setState("review");
      return;
    }
    // 原本這筆已換成單球：到球桿紀錄頁看，各球在背景逐一分析
    location.hash = `#/club/${encodeURIComponent(shot.setup.club)}`;
    for (const c of clips) {
      try {
        await onAnalyzed(c.id, await analyzeShotVideo(c, blob));
      } catch {
        /* 某一球分析失敗不影響其他球，之後可以打開那一球重新分析 */
      }
    }
  };

  if (state === "idle" || state === "scanning") {
    return (
      <section class="card split-card">
        <h2>自動剪成單球</h2>
        <p class="small">這支影片長 {mmss(duration * scale)}，可能連續打了好幾球。自動找出每一次揮桿，切成單球後各自分析，也能拿去五球練習和兩球並排。</p>
        {state === "scanning" ? (
          <>
            <progress value={progress} max={1} />
            <p class="muted small">正在找揮桿…{Math.round(progress * 100)}%（影片越長越久，請保持這個畫面）</p>
          </>
        ) : (
          <button type="button" class="button" onClick={scan}>找出每一次揮桿</button>
        )}
        {message && <p class="muted small" role="status">{message}</p>}
      </section>
    );
  }

  return (
    <section class="card split-card">
      <h2>找到 {swings.length} 次揮桿</h2>
      <p class="muted small">試揮的動作和真的擊球很像，請取消勾選不要的。每一球保留擊球前 3 秒到擊球後 2 秒。</p>
      <ul class="split-list">
        {swings.map((s, k) => (
          <li key={s.impact}>
            <label class={`split-item ${chosen[k] ? "is-on" : ""}`}>
              <input type="checkbox" checked={chosen[k]} disabled={state === "saving"} onChange={() => setChosen(chosen.map((c, i) => (i === k ? !c : c)))} />
              {thumbs[k] ? <img src={thumbs[k]} alt="" /> : <span class="split-thumb" />}
              <span>
                <b>第 {k + 1} 次</b>
                <small class="muted">{mmss(s.start * scale)}–{mmss(s.end * scale)}・擊球在 {mmss(s.impact * scale)}</small>
              </span>
            </label>
          </li>
        ))}
      </ul>
      <div class="round-actions">
        <button type="button" class="button primary" onClick={split} disabled={!picked.length || state === "saving"}>
          切成 {picked.length} 球
        </button>
        <button type="button" class="button" onClick={() => setState("idle")} disabled={state === "saving"}>取消</button>
      </div>
      {message && <p class="muted small" role="status">{message}</p>}
      <p class="muted small">切開後原本這筆長影片紀錄會換成單球紀錄，影片檔不會重新壓縮，畫質不變。</p>
    </section>
  );
}
