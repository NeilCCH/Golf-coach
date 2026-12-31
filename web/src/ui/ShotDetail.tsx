import { Fragment } from "preact";
import { photoDraft } from "../sim/photoDraft";
import { useEffect, useRef, useState } from "preact/hooks";
import { extractKeyframes } from "../analysis/poseExtractor";
import { analyzeShotVideo } from "../analysis/analyzeShot";
import { requestCoachFeedback, type Keyframe } from "../coach/client";
import { getShotVideo, settings } from "../storage/db";
import { SplitPanel } from "./SplitPanel";
import { SPLIT_SUGGEST_SECONDS } from "../analysis/swingSplit";
import { playbackTimeScale,
  ANALYZER_VERSION,
  hasCurrentTempo,
  cameraAngleLabel,
  handednessLabel,
  hasSwing,
  playbackSpeedLabel,
  sourceLabel,
  type CameraAngle,
  type CoachFeedback,
  type PlaybackSpeed,
  type ShotRecord,
  type SwingMetrics,
} from "../types";
import type { ShotActions } from "./App";
import { playerBackground } from "../profile/background";
import { activeShots, formatValue, SIM_FIELDS, withDerived, type SimSession, type SimShot } from "../sim/types";
import { ShotEditor } from "./SimSession";
import { simLinkLines } from "../speed/simLink";
import { ruleCoach } from "../coach/rules";
import { buildSharePrompt, jpegFile } from "../coach/share";
import { shiftText, toCm } from "../analysis/units";
import { clubKind, clubKindLabel, clubMismatch } from "../analysis/clubGuess";
import { effectiveTempo, isTempoIssue, MIN_PAIRS, tempoCorrection, shotTempoLines, tempoHistoryLines, validDeviceTempo, withEffectiveTempo, type EffectiveTempo } from "../analysis/tempo";
import { estimateSpeed, linkableSessions, TORSO_METERS, type SpeedEstimate } from "../speed/estimate";
import { ensureDuration } from "./videoDuration";
import { ExportTracerVideo, TracerCard, TracerOverlay, type TracerMode } from "./Tracer";
import type { Tracer } from "../tracer/tracer";
import type { DeviceTempo, SimLink } from "../types";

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
  const [rate, setRate] = useState(1);
  const [progress, setProgress] = useState<number>();
  const [coaching, setCoaching] = useState(false);
  const [error, setError] = useState<string>();
  const [duration, setDuration] = useState<number>();
  /** 球路線：拖拉時先改畫面，放開才存檔 */
  const [tracer, setTracer] = useState<Tracer | undefined>(shot.tracer);
  const [tracerMode, setTracerMode] = useState<TracerMode>();
  useEffect(() => {
    setTracer(shot.tracer);
    setTracerMode(undefined);
  }, [shot.id]);
  const saveTracer = (t: Tracer | undefined) => {
    setTracer(t);
    void actions.patch(shot.id, { tracer: t });
  };
  const chooseTracerMode = (m: TracerMode | undefined) => {
    setTracerMode(m);
    const v = videoRef.current;
    const impact = shot.metrics?.phases.impact;
    if (m && v) {
      v.pause();
      // 停在擊球前一點，球還在地上，比較好點
      if (impact !== undefined) v.currentTime = Math.max(clipStart, impact - 0.02);
    }
  };
  const sendFrames = settings.sendFrames;
  /** 剪出來的球只播放這一段 */
  const clipStart = shot.clip?.start ?? 0;
  const clipEnd = shot.clip?.end;

  useEffect(() => {
    let url: string | undefined;
    getShotVideo(shot).then((b) => {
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
    v.currentTime = Math.max(clipStart, Math.min(clipEnd ?? (v.duration || Infinity), v.currentTime + dir * frameStep));
  };

  const togglePlay = () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      if (clipEnd !== undefined && v.currentTime >= clipEnd - 0.02) v.currentTime = clipStart;
      v.playbackRate = rate;
      void v.play();
    } else v.pause();
  };

  const analyze = async () => {
    if (!blob) return;
    setError(undefined);
    setProgress(0);
    try {
      const metrics = await analyzeShotVideo(shot, blob, setProgress);
      await actions.patch(shot.id, { metrics, coach: undefined, coachedAt: undefined });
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
      const keyframes = await keyframesFor(metrics);
      const coach = await requestCoachFeedback(settings.apiKey, shot.setup, metrics, shot.playbackSpeed, keyframes, coachLines(), tempoNotes());
      await actions.patch(shot.id, { coach, coachedAt: Date.now() });
    } catch (e) {
      setError(e instanceof Error ? e.message : "AI 教練判斷失敗。");
    } finally {
      setCoaching(false);
    }
  };

  const tempo = effectiveTempo(shot, videoShots);
  /** 球友背景：模擬器對照、你平常的節奏（歷史平均，只供比較）、自述與累積數據 */
  const coachLines = () => [
    ...simLinkLines(shot.simLink),
    ...tempoHistoryLines(shot, tempo, videoShots),
    ...backgroundLines(playerBackground(simSessions, videoShots, { withTempo: false })),
  ];
  /** 這一球節奏的來源，放在這一球的數據旁邊 */
  const tempoNotes = () => shotTempoLines(shot, tempo);

  /** 關鍵畫格（依設定決定要不要附） */
  const keyframesFor = async (metrics: SwingMetrics): Promise<Keyframe[]> => {
    if (!blob || !sendFrames) return [];
    const wanted = [
      ["準備", metrics.phases.address],
      ["上桿頂點", metrics.phases.top],
      ["擊球附近", metrics.phases.impact],
      ["收桿", metrics.phases.finish],
    ].filter((p): p is [string, number] => p[1] !== undefined);
    const jpegs = await extractKeyframes(blob, wanted.map((p) => p[1]));
    return wanted.map(([label, videoTime], i) => ({ label, videoTime, jpegBase64: jpegs[i] }));
  };

  const [sharing, setSharing] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState(false);

  const copyPrompt = async (metrics: SwingMetrics) => {
    try {
      await navigator.clipboard.writeText(buildSharePrompt(shot.setup, metrics, shot.playbackSpeed, 0, coachLines(), tempoNotes()));
      setCopiedPrompt(true);
      setTimeout(() => setCopiedPrompt(false), 2500);
    } catch {
      setError("無法複製，請改用「分享給我的 AI」。");
    }
  };

  /** 文字＋畫格一起丟到分享選單；很多 App 收圖時會丟掉文字，所以也先複製到剪貼簿 */
  const sharePrompt = async (metrics: SwingMetrics) => {
    setError(undefined);
    setSharing(true);
    try {
      const frames = await keyframesFor(metrics);
      const text = buildSharePrompt(shot.setup, metrics, shot.playbackSpeed, frames.length, coachLines(), tempoNotes());
      await navigator.clipboard.writeText(text).catch(() => undefined);
      const files = frames.map((f, i) => jpegFile(f.jpegBase64, `${i + 1}-${f.label}.jpg`));
      if (navigator.share && (files.length === 0 || navigator.canShare?.({ files }))) {
        await navigator.share(files.length ? { text, files } : { text }).catch(() => undefined);
      } else {
        setError("這個瀏覽器不能直接分享，提問文字已複製，請貼到你的 AI App。");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "分享失敗。");
    } finally {
      setSharing(false);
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
  /** 給教練的數據：節奏換成最可信的一組（自填設備 → 校正後影片 → 影片） */
  const coachMetrics = metrics && withEffectiveTempo(metrics, tempo);

  return (
    <div class="page">
      <header class="header">
        <a class="icon-button" href={`#/club/${encodeURIComponent(shot.setup.club)}`} aria-label={`返回${shot.setup.club}的紀錄`}>
          <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6" /></svg>
        </a>
        <div class="grow">
          <h1 class="h-small">{shot.setup.club}</h1>
          <p class="muted small">
            {handednessLabel[shot.setup.handedness]}・{cameraAngleLabel[shot.setup.cameraAngle]}・{sourceLabel[shot.source]}
            {shot.recordedFrameRate ? `・${Math.round(shot.recordedFrameRate)} fps` : ""}
          </p>
        </div>
        <button type="button" class="icon-button" aria-label={shot.clip ? "下載原本整支影片" : "下載影片"} onClick={download} disabled={!blob}>
          <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v11M7 10l5 5 5-5M5 20h14" /></svg>
        </button>
      </header>

      {videoUrl ? (
        <div class="player-wrap">
        <video
          ref={videoRef}
          class="player"
          src={videoUrl}
          playsInline
          controls
          preload="auto"
          onLoadedMetadata={(e) => {
            const v = e.currentTarget;
            void ensureDuration(v).then((d) => {
              setDuration(d);
              if (shot.clip) v.currentTime = clipStart;
            });
          }}
          onTimeUpdate={(e) => {
            // 剪出來的球：播到片段結尾就停，拖出片段外就拉回來
            const v = e.currentTarget;
            if (clipEnd === undefined || duration === undefined) return;
            if (v.currentTime > clipEnd + 0.05) {
              v.pause();
              v.currentTime = clipEnd;
            } else if (v.currentTime < clipStart - 0.05) {
              v.currentTime = clipStart;
            }
          }}
        />
        {tracer && (
          <TracerOverlay videoRef={videoRef} shot={shot} tracer={tracer} mode={tracerMode} onDraft={setTracer} onCommit={saveTracer} />
        )}
        </div>
      ) : (
        <div class="player placeholder">{error ? "" : "載入影片中…"}</div>
      )}

      <div class="controls">
        <button type="button" class="icon-button" aria-label="上一格" onClick={() => step(-1)}>
          <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M15 18l-6-6 6-6" /></svg>
        </button>
        <button type="button" class="icon-button primary" aria-label="播放或暫停" onClick={togglePlay}>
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

      {videoUrl && <TracerCard shot={shot} tracer={tracer} mode={tracerMode} onMode={chooseTracerMode} onSave={saveTracer} video={blob} />}
      {blob && tracer && !tracerMode && <ExportTracerVideo shot={shot} tracer={tracer} video={blob} />}

      {shot.source === "library" && (
        <section class="card">
          <label>
            影片速度
            <select
              value={shot.playbackSpeed}
              onChange={(e) => void actions.patch(shot.id, { playbackSpeed: e.currentTarget.value as PlaybackSpeed })}
            >
              {(Object.keys(playbackSpeedLabel) as PlaybackSpeed[]).map((p) => (
                <option key={p} value={p}>{playbackSpeedLabel[p]}</option>
              ))}
            </select>
          </label>
          <p class="muted small">相簿裡的慢動作影片若已放慢，請選對倍率，節奏秒數才會正確。改完請重新分析。</p>
        </section>
      )}

      {!shot.clip && blob && duration !== undefined && duration * (playbackTimeScale[shot.playbackSpeed] ?? 1) > SPLIT_SUGGEST_SECONDS && (
        <SplitPanel
          shot={shot}
          blob={blob}
          duration={duration}
          onSplit={(clips) => actions.split(shot.id, clips)}
          onAnalyzed={(id, metrics) => actions.patch(id, { metrics })}
        />
      )}

      {/* 自填設備數據：匯入影片時就能填，不用等分析跑完 */}
      <DeviceTempoCard shot={shot} videoShots={videoShots} onSave={(deviceTempo) => void actions.patch(shot.id, { deviceTempo })} />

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

      {metrics && (metrics.analyzerVersion ?? 1) < ANALYZER_VERSION && progress === undefined && (
        <p class={hasCurrentTempo(metrics) ? "notice small" : "issue"}>
          {hasCurrentTempo(metrics)
            ? "分析方法已更新：重新分析後會記錄準備站姿，用來猜你拿的是木桿還是鐵桿。按上方「重新分析」即可。"
            : "分析方法已更新（上桿／下桿時間判斷更準、加入桿速估計），請按上方「重新分析」。"}
        </p>
      )}

      {metrics && <MetricsCard metrics={metrics} tempo={tempo} cameraAngle={shot.setup.cameraAngle} onSeek={seek} offset={clipStart} />}

      {metrics && (
        <ClubCheck
          shot={shot}
          videoShots={videoShots}
          onClub={(club) => void actions.patch(shot.id, { setup: { ...shot.setup, club }, clubChecked: true })}
          onConfirm={() => void actions.patch(shot.id, { clubChecked: true })}
        />
      )}


      {metrics && hasSwing(metrics) && (
        <SpeedCard
          shot={shot}
          estimate={estimateSpeed(shot, videoShots, simSessions, settings.profile?.driverCarry)}
          simSessions={simSessions}
          onLink={(simLink) => void actions.patch(shot.id, { simLink })}
          onClub={(club) => void actions.patch(shot.id, { setup: { ...shot.setup, club } })}
        />
      )}

      {coachMetrics && <CoachCard feedback={ruleCoach(shot.setup, coachMetrics, shot.simLink)} badge="本機規則判斷・離線" />}

      {metrics && shot.coach && <CoachCard feedback={shot.coach} badge="AI 教練判斷" />}

      {metrics && hasSwing(metrics) && (
        <section class="card ask-ai">
          <h2>問 AI 教練</h2>
          <p class="muted small">
            把這一球的數據{sendFrames ? "和 4 張關鍵畫格" : ""}丟給你自己的 Claude、ChatGPT 或 Gemini App，用你原本的訂閱，不用 API Key。
          </p>
          <div class="grid2">
            <button type="button" class="button primary" disabled={sharing || !blob} onClick={() => sharePrompt(coachMetrics!)}>
              {sharing ? "準備中…" : "分享給我的 AI"}
            </button>
            <button type="button" class="button" onClick={() => copyPrompt(coachMetrics!)}>
              {copiedPrompt ? "已複製" : "只複製提問文字"}
            </button>
          </div>
          {settings.apiKey ? (
            coaching ? (
              <p class="progress" role="status">AI 教練判斷中，約需 10–60 秒…</p>
            ) : (
              <>
                <button type="button" class="button" onClick={() => askCoach(coachMetrics!)}>
                  {shot.coach ? "在 App 內請 Claude 重新判斷" : "在 App 內請 Claude 判斷"}
                </button>
                <p class="muted tiny">使用你在「設定」填的 API Key，結果會存在這支影片。</p>
              </>
            )
          ) : (
            <p class="muted tiny">選配：在「設定」填 Claude API Key，就能直接在 App 內判斷並保存結果。</p>
          )}
        </section>
      )}
    </div>
  );
}

function MetricsCard({ metrics, tempo, cameraAngle, onSeek, offset = 0 }: {
  metrics: SwingMetrics;
  /** 剪出來的球：時間從片段開頭算 */
  offset?: number;
  tempo?: EffectiveTempo;
  cameraAngle: CameraAngle;
  onSeek: (t: number) => void;
}) {
  const phases: [string, number | undefined][] = [
    ["準備", metrics.phases.address],
    ["上桿頂點", metrics.phases.top],
    ["擊球", metrics.phases.impact],
    ["收桿", metrics.phases.finish],
  ];
  const fmt = (v: number | undefined, f: (v: number) => string) => (v === undefined ? "無法計算" : f(v));
  return (
    <section class="card">
      <h2>動作階段（點選跳到該畫格）</h2>
      <div class="phases">
        {phases.map(([label, t]) => (
          <button key={label} type="button" class="phase" disabled={t === undefined} onClick={() => t !== undefined && onSeek(t)}>
            <strong>{label}</strong>
            <small class="mono">{t === undefined ? "—" : `${(t - offset).toFixed(2)}s`}</small>
          </button>
        ))}
      </div>
      <dl class="metrics">
        <dt>上桿時間</dt><dd>{fmt(tempo?.backswing ?? metrics.backswingSeconds, (v) => `${v.toFixed(2)} 秒`)}</dd>
        <dt>下桿時間</dt><dd>{fmt(tempo?.downswing ?? metrics.downswingSeconds, (v) => `${v.toFixed(2)} 秒`)}</dd>
        <dt>節奏比</dt><dd>{fmt(tempo?.ratio ?? metrics.tempoRatio, (v) => `${v.toFixed(1)} : 1`)}</dd>
        <dt class="tempo-src">節奏來源</dt>
        <dd class="tempo-src">
          {tempo?.source === "device"
            ? "自填設備數據"
            : tempo?.source === "corrected"
              ? `影片估計（已依 ${tempo.pairs} 球設備數據校正）`
              : "影片估計"}
        </dd>
        <dt>軀幹角度（準備→擊球）</dt>
        <dd>{fmt(metrics.torsoTiltAddress, (a) => (metrics.torsoTiltImpact === undefined ? `${a.toFixed(0)}°` : `${a.toFixed(0)}° → ${metrics.torsoTiltImpact.toFixed(0)}°`))}</dd>
        <dt>頭部位移（準備→擊球）</dt>
        <dd>{fmt(metrics.headShiftX, (x) => `約 ${shiftText(x, metrics.headShiftY)}`)}</dd>
        {cameraAngle === "faceOn" && metrics.addressStance !== undefined && (
          <>
            <dt>準備站寬</dt>
            <dd>約肩寬的 {metrics.addressStance.toFixed(1)} 倍</dd>
          </>
        )}
        {cameraAngle === "downTheLine" && metrics.addressReach !== undefined && (
          <>
            <dt>準備時雙手離骨盆</dt>
            <dd>約 {toCm(metrics.addressReach)} 公分</dd>
          </>
        )}
        <dt>有效偵測畫格</dt><dd>{Math.round(metrics.validFrameRatio * 100)}%</dd>
      </dl>
      {metrics.issues.filter((i) => tempo?.source !== "device" || !isTempoIssue(i)).map((issue) => (
        <p key={issue} class="issue">{issue}</p>
      ))}
      <p class="muted tiny">數據來源：手機本機姿勢偵測（2D）。桿面角、桿頭路徑與球路需另外由模擬器或球路追蹤取得。</p>
    </section>
  );
}

/** 自填設備數據：其他設備量到的上桿／下桿秒數，比影片準，也用來校正影片 */
function DeviceTempoCard({ shot, videoShots, onSave }: {
  shot: ShotRecord;
  videoShots: ShotRecord[];
  onSave: (t: DeviceTempo | undefined) => void;
}) {
  const saved = shot.deviceTempo;
  const [editing, setEditing] = useState(false);
  const [back, setBack] = useState(saved ? String(saved.backswing) : "");
  const [down, setDown] = useState(saved ? String(saved.downswing) : "");
  const correction = tempoCorrection(videoShots);
  const pairs = videoShots.filter(
    (s) => validDeviceTempo(s.deviceTempo) && s.metrics?.backswingSeconds !== undefined && hasCurrentTempo(s.metrics),
  ).length;
  const num = (v: string) => {
    const n = Number(v.replace(",", "."));
    return v.trim() && Number.isFinite(n) && n > 0 ? n : undefined;
  };
  const b = num(back);
  const d = num(down);

  return (
    <section class="card device-tempo">
      <div class="row">
        <h2>自填設備數據</h2>
        {saved && !editing && (
          <button type="button" class="link push" onClick={() => setEditing(true)}>修改</button>
        )}
      </div>
      {saved && !editing ? (
        <p class="small">上桿 {saved.backswing.toFixed(2)} 秒・下桿 {saved.downswing.toFixed(2)} 秒・節奏 {(saved.backswing / saved.downswing).toFixed(1)} : 1</p>
      ) : (
        <>
          <p class="muted small">有其他設備（手錶、揮桿感測器）量到這一球的節奏，可以填在這裡；比影片準，會優先使用。</p>
          <div class="grid2">
            <label>
              上桿（秒）
              <input type="number" inputMode="decimal" step="0.01" placeholder="例：0.93" value={back} onInput={(e) => setBack(e.currentTarget.value)} />
            </label>
            <label>
              下桿（秒）
              <input type="number" inputMode="decimal" step="0.01" placeholder="例：0.34" value={down} onInput={(e) => setDown(e.currentTarget.value)} />
            </label>
          </div>
          <div class="grid2">
            {saved ? (
              <button type="button" class="button small-button" onClick={() => { onSave(undefined); setBack(""); setDown(""); setEditing(false); }}>清除</button>
            ) : <span />}
            <button
              type="button"
              class="button primary small-button"
              disabled={b === undefined || d === undefined}
              onClick={() => { onSave({ backswing: b!, downswing: d! }); setEditing(false); }}
            >
              儲存
            </button>
          </div>
        </>
      )}
      <p class="muted tiny">
        {correction
          ? `已有 ${correction.n} 球對照：影片上桿平均${correction.backswing >= 0 ? "少算" : "多算"} ${Math.abs(correction.backswing).toFixed(2)} 秒、下桿${correction.downswing >= 0 ? "少算" : "多算"} ${Math.abs(correction.downswing).toFixed(2)} 秒，沒有自填的影片會自動校正。`
          : `累積 ${MIN_PAIRS} 球「影片＋設備數據」後，會自動校正其他影片的節奏（目前 ${pairs} 球）。`}
      </p>
    </section>
  );
}

/** 站姿看起來和記錄的球桿不一樣時提醒（木桿／鐵桿），可以一鍵改或確認沒記錯 */
function ClubCheck({ shot, videoShots, onClub, onConfirm }: {
  shot: ShotRecord;
  videoShots: ShotRecord[];
  onClub: (club: string) => void;
  onConfirm: () => void;
}) {
  const guess = clubMismatch(shot, videoShots);
  if (!guess) return null;
  const fromBag = settings.bag.map((b) => b.club).filter((c) => clubKind(c) === guess.kind);
  const choices = (fromBag.length > 0 ? fromBag : guess.kind === "wood" ? ["1 號木", "3 號木"] : ["7 號鐵", "P 桿"]).slice(0, 5);
  return (
    <section class="card club-check" role="status">
      <h2>球桿記對了嗎？</h2>
      <p class="small">
        準備站姿看起來比較像<strong>{clubKindLabel[guess.kind]}</strong>，這支影片記的是 {shot.setup.club}。{guess.reason}
      </p>
      <p class="muted tiny">
        {guess.basis === "personal" ? "依你自己的影片比較。" : "依一般球友的站姿粗估，只在差很多時提醒。"}球桿記錯會讓桿速、距離估計和教練建議都不準。
      </p>
      <div class="row wrap">
        {choices.map((c) => (
          <button key={c} type="button" class="button small-button" onClick={() => onClub(c)}>改成 {c}</button>
        ))}
        <button type="button" class="button small-button" onClick={onConfirm}>沒記錯，是 {shot.setup.club}</button>
      </div>
    </section>
  );
}

function SpeedCard({ shot, estimate, simSessions, onLink, onClub }: {
  shot: ShotRecord;
  estimate: SpeedEstimate | undefined;
  simSessions: SimSession[];
  onLink: (link: SimLink | undefined) => void;
  onClub: (club: string) => void;
}) {
  const r0 = (v: number) => Math.round(v);
  const angle = cameraAngleLabel[shot.setup.cameraAngle];
  return (
    <section class="card speed-card">
      <h2>桿頭速度與距離估計</h2>
      {!estimate ? (
        <p class="muted small">這支影片量不到下桿手速（可能下桿太快、畫格太少，或身體沒有完整入鏡）。</p>
      ) : (
        <>
          <dl class="metrics">
            <dt>下桿手部最高速度</dt>
            <dd>約 {(estimate.handSpeed * TORSO_METERS).toFixed(1)} 公尺／秒</dd>
            {estimate.clubSpeed && (
              <>
                <dt>{estimate.calibratedModel ? "估計桿頭速度" : "桿頭速度（粗估）"}</dt>
                <dd><strong>{r0(estimate.clubSpeed.value)} mph</strong> <small class="muted">（{r0(estimate.clubSpeed.lo)}–{r0(estimate.clubSpeed.hi)}）</small></dd>
                <dt>估計球速</dt>
                <dd>{r0(estimate.ballSpeed!.lo)}–{r0(estimate.ballSpeed!.hi)} mph</dd>
                <dt>估計飛行距離 Carry</dt>
                <dd><strong>{r0(estimate.carry!.lo)}–{r0(estimate.carry!.hi)} 碼</strong></dd>
              </>
            )}
            {estimate.actual?.clubSpeed !== undefined && (
              <>
                <dt>模擬器實測</dt>
                <dd>
                  {estimate.actual.clubSpeed} mph
                  {estimate.actual.carry !== undefined ? `・${estimate.actual.carry} 碼` : ""}
                </dd>
              </>
            )}
          </dl>
          {estimate.clubSpeed && (
            <p class="muted tiny">
              {estimate.calibratedModel
                ? `依你 ${estimate.calibrated} 球${angle}機位的影片＋模擬器配對校正`
                : estimate.prior?.source === "sim"
                  ? `還沒校正：影片粗估再參考你這支桿 ${estimate.prior.n} 球模擬器桿速（中位數 ${r0(estimate.prior.value)} mph）`
                  : estimate.prior?.source === "profile"
                    ? `還沒校正：影片粗估再參考你在「我的檔案」自估的一號木距離（約 ${r0(estimate.prior.value)} mph）`
                    : "還沒校正，先用一般球友的手速與桿速比例粗估，誤差約 ±20%；有這支桿的模擬器紀錄，或在「我的檔案」填自估一號木距離，會準很多"}
              {estimate.capped ? "；影片算出的速度高得不合理（可能是偵測跳動），已壓回合理上限" : ""}
              ；距離換算用
              {estimate.basis?.personal ? `你這支桿 ${estimate.basis.n} 球模擬器數據` : "一般業餘球友的平均（這支桿的模擬器數據不到 3 球）"}。
              球速、距離還會受擊球點與發射條件影響，請當參考範圍。
            </p>
          )}
          {!estimate.calibratedModel && (
            <div class="calib">
              <div class="row">
                <span class="small">{angle}機位校正進度</span>
                <span class="push mono small">{estimate.calibrated} / {estimate.needed} 球</span>
              </div>
              <progress value={Math.min(estimate.calibrated, estimate.needed)} max={estimate.needed} />
              <p class="muted tiny">
                在模擬器打球時同時錄影，輸入那一球的模擬器數據。累積 {estimate.needed} 球同機位的配對後，估計會換成你自己的比例，準很多。
              </p>
            </div>
          )}
          {estimate.lowFrameRate && (
            <p class="issue">下桿只拍到很少畫格，手速誤差較大。建議用 iPhone 慢動作（120／240 fps）錄影。</p>
          )}
        </>
      )}
      <SimLinkEditor shot={shot} simSessions={simSessions} onLink={onLink} onClub={onClub} />
    </section>
  );
}

function SimLinkEditor({ shot, simSessions, onLink, onClub }: {
  shot: ShotRecord;
  simSessions: SimSession[];
  onLink: (link: SimLink | undefined) => void;
  onClub: (club: string) => void;
}) {
  /** 照片上認出的球桿和這支影片記的不一樣時，提示要不要改 */
  const [clubHint, setClubHint] = useState<string>();
  const [mode, setMode] = useState<"closed" | "pick" | "manual">("closed");
  const [draft, setDraft] = useState<Omit<SimShot, "id">>();
  const [photoState, setPhotoState] = useState<string>();
  const [photoBusy, setPhotoBusy] = useState(false);
  const photoInput = useRef<HTMLInputElement>(null);
  const sessions = linkableSessions(shot.setup.club, simSessions);
  const [sessionId, setSessionId] = useState(shot.simLink?.sessionId ?? sessions[0]?.id ?? "");
  const link = shot.simLink;
  const session = sessions.find((s) => s.id === sessionId);

  /** 拍模擬器螢幕或選截圖：有 API Key 用 Claude 讀，沒有就用本機文字辨識 */
  const readPhoto = async (e: Event) => {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    setPhotoState(settings.apiKey ? "AI 讀取中…" : "本機辨識中…（第一次要下載辨識資料，請稍候）");
    setPhotoBusy(true);
    try {
      let values: Partial<SimShot> | undefined;
      if (settings.apiKey) {
        const { imageFileToJpegBase64, readSimulatorPhotos } = await import("../sim/coach");
        const { shots } = await readSimulatorPhotos(settings.apiKey, [await imageFileToJpegBase64(file)]);
        if (shots[0]) values = shots[0];
      } else {
        const { readSimPhotoLocally } = await import("../sim/ocr");
        const { shot: read, found, club } = await readSimPhotoLocally(file);
        if (found >= 2) values = read;
        setClubHint(club && club !== shot.setup.club ? club : undefined);
      }
      if (!values) {
        setPhotoState("照片中認不出模擬器數字。請正對螢幕、拍清楚一點，或改用手動輸入。");
        return;
      }
      // 只用這次讀到的數字，沒讀到的欄位留空；舊的場次連結在儲存時一起清掉
      setDraft(photoDraft(values));
      setPhotoState(undefined);
      setMode("manual");
    } catch {
      setPhotoState("讀取照片失敗，請再試一次或改用手動輸入。");
    } finally {
      setPhotoBusy(false);
    }
  };

  if (mode === "manual") {
    const { sessionId: _s, simShotId: _i, ...fields } = link ?? {};
    return (
      <>
        {draft && <p class="notice small" role="status">已從照片讀出數字，請對照螢幕檢查，尤其是左右方向；沒讀到的欄位可以補上。</p>}
        <ShotEditor
          shot={{ id: "link", ...(draft ?? fields) }}
          isNew={!link}
          onCancel={() => {
            setDraft(undefined);
            setMode("closed");
          }}
          onSave={({ id: _id, excluded: _ex, ...values }) => {
            onLink(values);
            setDraft(undefined);
            setMode("closed");
          }}
        />
      </>
    );
  }

  const photoButton = (
    <>
      <button type="button" class={`button${link ? " small-button" : " primary"}`} disabled={photoBusy} onClick={() => photoInput.current?.click()}>
        {link ? "重新拍照讀取" : "拍螢幕／選截圖"}
      </button>
      <input ref={photoInput} type="file" accept="image/*" hidden onChange={readPhoto} />
    </>
  );
  const clubNote = clubHint && clubHint !== shot.setup.club && (
    <div class="notice small" role="status">
      模擬器畫面顯示的球桿是 {clubHint}，這支影片記的是 {shot.setup.club}。
      <div class="row">
        <button type="button" class="button small-button" onClick={() => { onClub(clubHint); setClubHint(undefined); }}>改成 {clubHint}</button>
        <button type="button" class="button small-button" onClick={() => setClubHint(undefined)}>不用</button>
      </div>
    </div>
  );
  const photoNote = (
    <>
      {photoState && <p class="notice small" role="status">{photoState}</p>}
      {clubNote}
    </>
  );

  if (mode === "closed") {
    return link ? (
      <div class="sim-link">
        <SimLinkData link={link} />
        <div class="row">
          <button type="button" class="button small-button" onClick={() => setMode("manual")}>編輯數據</button>
          {photoButton}
          {sessions.length > 0 && <button type="button" class="button small-button" onClick={() => setMode("pick")}>改選場次</button>}
          <button type="button" class="button small-button" onClick={() => onLink(undefined)}>取消對應</button>
        </div>
        {photoNote}
      </div>
    ) : (
      <div class="sim-link">
        {photoButton}
        {photoNote}
        {sessions.length > 0 && (
          <button type="button" class="button" onClick={() => setMode("pick")}>從模擬器紀錄選這一球</button>
        )}
        <button type="button" class="button" onClick={() => setMode("manual")}>手動輸入數字</button>
        <p class="muted tiny">拍模擬器這一球的結果畫面（或選截圖），手機會自動讀出數字{settings.apiKey ? "" : "，不用 API Key"}。補上模擬器數據後，會顯示在這裡、加入桿速校正，並一起給 AI 教練參考。</p>
      </div>
    );
  }

  return (
    <div class="sim-link">
      <label>
        模擬器場次（{shot.setup.club}）
        <select value={sessionId} onChange={(e) => setSessionId(e.currentTarget.value)}>
          {sessions.map((s) => (
            <option key={s.id} value={s.id}>
              {new Date(s.createdAt).toLocaleDateString("zh-TW")}{s.device ? ` ${s.device}` : ""}（{activeShots(s).length} 球）
            </option>
          ))}
        </select>
      </label>
      {session && (
        <div class="choice-row sim-pick">
          {activeShots(session).map((s, i) =>
            s.clubSpeed ? (
              <button
                key={s.id}
                type="button"
                class={link?.simShotId === s.id ? "is-on" : ""}
                onClick={() => {
                  const { id, excluded: _ex, ...values } = s;
                  onLink({ ...values, sessionId: session.id, simShotId: id });
                  setMode("closed");
                }}
              >
                第 {i + 1} 球・{s.clubSpeed} mph{s.carry !== undefined ? `・${s.carry} 碼` : ""}
              </button>
            ) : null,
          )}
        </div>
      )}
      <button type="button" class="button small-button" onClick={() => setMode("closed")}>取消</button>
    </div>
  );
}

/** 已對應的模擬器數據：只列出有填的欄位 */
function SimLinkData({ link }: { link: SimLink }) {
  const full = withDerived({ id: "link", ...link });
  const filled = SIM_FIELDS.filter((f) => full[f.key] !== undefined);
  return (
    <>
      <h3 class="sub-h">這一球的模擬器數據{link.shotType ? `・${link.shotType}` : ""}</h3>
      <dl class="metrics">
        {filled.map((f) => (
          <Fragment key={f.key}>
            <dt>{f.label}</dt>
            <dd>{formatValue(f.key, full[f.key])}</dd>
          </Fragment>
        ))}
      </dl>
    </>
  );
}

const confidenceLabel = { high: "判斷信心：高", medium: "判斷信心：中", low: "判斷信心：低" };

function CoachCard({ feedback, badge }: { feedback: CoachFeedback; badge: string }) {
  return (
    <section class="card coach">
      <div class="row">
        <span class="eyebrow">主要現象</span>
        <span class="badge push">{badge}</span>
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
