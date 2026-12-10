import { useEffect, useRef, useState } from "preact/hooks";
import { extractKeyframes, extractPose } from "../analysis/poseExtractor";
import { analyzeSwing } from "../analysis/swingAnalyzer";
import { requestCoachFeedback, type Keyframe } from "../coach/client";
import { getVideo, settings } from "../storage/db";
import {
  cameraAngleLabel,
  handednessLabel,
  hasSwing,
  playbackSpeedLabel,
  playbackTimeScale,
  sourceLabel,
  type CoachFeedback,
  type PlaybackSpeed,
  type ShotRecord,
  type SwingMetrics,
} from "../types";
import type { ShotActions } from "./App";
import { playerBackground } from "../profile/background";
import type { SimSession } from "../sim/types";

interface Props {
  shot: ShotRecord;
  actions: ShotActions;
  simSessions: SimSession[];
  videoShots: ShotRecord[];
}

export function ShotDetail({ shot, actions, simSessions, videoShots }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [blob, setBlob] = useState<Blob>();
  const [videoUrl, setVideoUrl] = useState<string>();
  const [rate, setRate] = useState(0.25);
  const [progress, setProgress] = useState<number>();
  const [coaching, setCoaching] = useState(false);
  const [error, setError] = useState<string>();
  const sendFrames = settings.sendFrames;

  useEffect(() => {
    let url: string | undefined;
    getVideo(shot.id).then((b) => {
      if (!b) {
        setError("找不到影片檔，可能已被瀏覽器清除。");
        return;
      }
      setBlob(b);
      url = URL.createObjectURL(b);
      setVideoUrl(url);
    });
    return () => url && URL.revokeObjectURL(url);
  }, [shot.id]);

  const frameStep = 1 / (shot.recordedFrameRate || 30);

  const seek = (t: number) => {
    const v = videoRef.current;
    if (!v) return;
    v.pause();
    v.currentTime = t;
  };

  const step = (dir: number) => {
    const v = videoRef.current;
    if (!v) return;
    v.pause();
    v.currentTime = Math.max(0, Math.min(v.duration || Infinity, v.currentTime + dir * frameStep));
  };

  const togglePlay = () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      v.playbackRate = rate;
      void v.play();
    } else v.pause();
  };

  const analyze = async () => {
    if (!blob) return;
    setError(undefined);
    setProgress(0);
    try {
      // 已知錄影影格率時照實際影格率取樣，避免重複分析同一格
      const samplesPerSecond = shot.recordedFrameRate ? Math.min(60, Math.round(shot.recordedFrameRate)) : 60;
      const sequence = await extractPose(blob, { samplesPerSecond, onProgress: setProgress });
      const metrics = analyzeSwing(sequence, playbackTimeScale[shot.playbackSpeed]);
      await actions.update({ ...shot, metrics, coach: undefined, coachedAt: undefined });
    } catch (e) {
      setError(e instanceof Error ? `分析失敗：${e.message}` : "分析失敗。");
    } finally {
      setProgress(undefined);
    }
  };

  const askCoach = async (metrics: SwingMetrics) => {
    if (!blob) return;
    setError(undefined);
    setCoaching(true);
    try {
      let keyframes: Keyframe[] = [];
      if (sendFrames) {
        const wanted = [
          ["準備", metrics.phases.address],
          ["上桿頂點", metrics.phases.top],
          ["擊球附近", metrics.phases.impact],
          ["收桿", metrics.phases.finish],
        ].filter((p): p is [string, number] => p[1] !== undefined);
        const jpegs = await extractKeyframes(blob, wanted.map((p) => p[1]));
        keyframes = wanted.map(([label, videoTime], i) => ({ label, videoTime, jpegBase64: jpegs[i] }));
      }
      const coach = await requestCoachFeedback(
        settings.apiKey, shot.setup, metrics, shot.playbackSpeed, keyframes,
        backgroundLines(playerBackground(simSessions, videoShots)),
      );
      await actions.update({ ...shot, coach, coachedAt: Date.now() });
    } catch (e) {
      setError(e instanceof Error ? e.message : "AI 教練判斷失敗。");
    } finally {
      setCoaching(false);
    }
  };

  const download = () => {
    if (!blob) return;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `golf-${new Date(shot.createdAt).toISOString().slice(0, 19).replace(/[:T]/g, "-")}.${blob.type.includes("webm") ? "webm" : "mp4"}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  const metrics = shot.metrics;

  return (
    <div class="page">
      <header class="header">
        <a class="icon-button" href="#/" aria-label="返回首頁">
          <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6" /></svg>
        </a>
        <div class="grow">
          <h1 class="h-small">{shot.setup.club}</h1>
          <p class="muted small">
            {handednessLabel[shot.setup.handedness]}・{cameraAngleLabel[shot.setup.cameraAngle]}・{sourceLabel[shot.source]}
            {shot.recordedFrameRate ? `・${Math.round(shot.recordedFrameRate)} fps` : ""}
          </p>
        </div>
        <button type="button" class="icon-button" aria-label="下載影片" onClick={download} disabled={!blob}>
          <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v11M7 10l5 5 5-5M5 20h14" /></svg>
        </button>
      </header>

      {videoUrl ? (
        <video ref={videoRef} class="player" src={videoUrl} playsInline controls preload="auto" />
      ) : (
        <div class="player placeholder">{error ? "" : "載入影片中…"}</div>
      )}

      <div class="controls">
        <button type="button" class="icon-button" aria-label="上一格" onClick={() => step(-1)}>
          <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M15 18l-6-6 6-6" /></svg>
        </button>
        <button type="button" class="icon-button primary" aria-label="慢放或暫停" onClick={togglePlay}>
          <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M7 4l13 8-13 8z" /></svg>
        </button>
        <button type="button" class="icon-button" aria-label="下一格" onClick={() => step(1)}>
          <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M9 6l6 6-6 6" /></svg>
        </button>
        <label class="push inline">
          速度
          <select value={String(rate)} onChange={(e) => {
            const r = Number(e.currentTarget.value);
            setRate(r);
            if (videoRef.current) videoRef.current.playbackRate = r;
          }}>
            <option value="0.1">0.1×</option>
            <option value="0.25">0.25×</option>
            <option value="0.5">0.5×</option>
            <option value="1">1×</option>
          </select>
        </label>
      </div>

      {shot.source === "library" && (
        <section class="card">
          <label>
            影片速度
            <select
              value={shot.playbackSpeed}
              onChange={(e) => void actions.update({ ...shot, playbackSpeed: e.currentTarget.value as PlaybackSpeed })}
            >
              {(Object.keys(playbackSpeedLabel) as PlaybackSpeed[]).map((p) => (
                <option key={p} value={p}>{playbackSpeedLabel[p]}</option>
              ))}
            </select>
          </label>
          <p class="muted small">相簿裡的慢動作影片若已放慢，請選對倍率，節奏秒數才會正確。改完請重新分析。</p>
        </section>
      )}

      {error && <p class="error" role="alert">{error}</p>}

      {progress !== undefined ? (
        <div class="progress" role="status">
          <span>本機姿勢分析中… {Math.round(progress * 100)}%</span>
          <progress value={progress} max={1} />
          <small class="muted">第一次使用要載入約 25 MB 的模型，之後離線也能用。</small>
        </div>
      ) : (
        <button type="button" class="button primary" onClick={analyze} disabled={!blob}>
          {metrics ? "重新分析" : "分析揮桿"}
        </button>
      )}

      {metrics && <MetricsCard metrics={metrics} onSeek={seek} />}

      {metrics && shot.coach && <CoachCard feedback={shot.coach} />}

      {metrics && hasSwing(metrics) && (
        coaching ? (
          <p class="progress" role="status">AI 教練判斷中，約需 10–60 秒…</p>
        ) : (
          <>
            <button type="button" class="button" onClick={() => askCoach(metrics)}>
              {shot.coach ? "請 AI 教練重新判斷" : "請 AI 教練判斷"}
            </button>
            <p class="muted small">
              {sendFrames ? "會傳送 4 張關鍵畫格與分析數據給 Claude。可在「設定」改成只傳數據。" : "只傳送分析數據，不傳畫格。"}
            </p>
          </>
        )
      )}
    </div>
  );
}

function MetricsCard({ metrics, onSeek }: { metrics: SwingMetrics; onSeek: (t: number) => void }) {
  const phases: [string, number | undefined][] = [
    ["準備", metrics.phases.address],
    ["上桿頂點", metrics.phases.top],
    ["擊球", metrics.phases.impact],
    ["收桿", metrics.phases.finish],
  ];
  const fmt = (v: number | undefined, f: (v: number) => string) => (v === undefined ? "無法計算" : f(v));
  const sign = (v: number) => `${v >= 0 ? "+" : ""}${v.toFixed(2)}`;
  return (
    <section class="card">
      <h2>動作階段（點選跳到該畫格）</h2>
      <div class="phases">
        {phases.map(([label, t]) => (
          <button key={label} type="button" class="phase" disabled={t === undefined} onClick={() => t !== undefined && onSeek(t)}>
            <strong>{label}</strong>
            <small class="mono">{t === undefined ? "—" : `${t.toFixed(2)}s`}</small>
          </button>
        ))}
      </div>
      <dl class="metrics">
        <dt>上桿時間</dt><dd>{fmt(metrics.backswingSeconds, (v) => `${v.toFixed(2)} 秒`)}</dd>
        <dt>下桿時間</dt><dd>{fmt(metrics.downswingSeconds, (v) => `${v.toFixed(2)} 秒`)}</dd>
        <dt>節奏比</dt><dd>{fmt(metrics.tempoRatio, (v) => `${v.toFixed(1)} : 1`)}</dd>
        <dt>軀幹角度（準備→擊球）</dt>
        <dd>{fmt(metrics.torsoTiltAddress, (a) => (metrics.torsoTiltImpact === undefined ? `${a.toFixed(0)}°` : `${a.toFixed(0)}° → ${metrics.torsoTiltImpact.toFixed(0)}°`))}</dd>
        <dt>頭部位移（軀幹長度比例）</dt>
        <dd>{fmt(metrics.headShiftX, (x) => `水平 ${sign(x)}・垂直 ${sign(metrics.headShiftY ?? 0)}`)}</dd>
        <dt>有效偵測畫格</dt><dd>{Math.round(metrics.validFrameRatio * 100)}%</dd>
      </dl>
      {metrics.issues.map((issue) => (
        <p key={issue} class="issue">{issue}</p>
      ))}
      <p class="muted tiny">數據來源：手機本機姿勢偵測（2D）。桿面角、桿頭路徑與球路需另外由模擬器或球路追蹤取得。</p>
    </section>
  );
}

const confidenceLabel = { high: "判斷信心：高", medium: "判斷信心：中", low: "判斷信心：低" };

function CoachCard({ feedback }: { feedback: CoachFeedback }) {
  return (
    <section class="card coach">
      <div class="row">
        <span class="eyebrow">主要現象</span>
        <span class="badge push">AI 教練判斷</span>
      </div>
      <h2 class="headline">{feedback.headline}</h2>
      <ul class="evidence">
        {feedback.evidence.map((e) => <li key={e}>{e}</li>)}
      </ul>
      <dl class="coach-grid">
        <dt>下一組</dt><dd>{feedback.drill}</dd>
        <dt>複測</dt><dd>{feedback.retest_metric}</dd>
      </dl>
      {feedback.needs_reshoot && feedback.reshoot_reason && <p class="issue">{feedback.reshoot_reason}</p>}
      {feedback.data_gaps.length > 0 && <p class="muted small">這次無法判斷：{feedback.data_gaps.join("、")}</p>}
      <p class="muted small">{confidenceLabel[feedback.confidence] ?? confidenceLabel.low}</p>
    </section>
  );
}

function backgroundLines(b: { profile?: string[]; insights?: string[] }): string[] {
  return [...(b.profile ?? []), ...(b.insights ?? []).map((l) => `數據：${l}`)];
}
