import { useEffect, useRef, useState } from "preact/hooks";
import { cameraAngleLabel, type ShotSetup } from "../types";

export const MAX_RECORDING_SECONDS = 15;

const MIME_CANDIDATES = ["video/mp4;codecs=avc1", "video/mp4", "video/webm;codecs=vp9", "video/webm"];

function pickMimeType(): string | undefined {
  if (typeof MediaRecorder === "undefined") return undefined;
  return MIME_CANDIDATES.find((m) => MediaRecorder.isTypeSupported(m));
}

interface Props {
  setup: ShotSetup;
  onFinished: (blob: Blob, frameRate?: number) => void;
}

export function Capture({ setup, onFinished }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | undefined>(undefined);
  const recorderRef = useRef<MediaRecorder | undefined>(undefined);
  const wakeLockRef = useRef<{ release: () => Promise<void> } | undefined>(undefined);
  const [ready, setReady] = useState(false);
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [frameRate, setFrameRate] = useState<number>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setError("這個瀏覽器不支援相機。請改用「上傳影片」。");
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: {
            facingMode: { ideal: "environment" },
            width: { ideal: 1920 },
            height: { ideal: 1080 },
            frameRate: { ideal: 60 },
          },
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        setFrameRate(stream.getVideoTracks()[0]?.getSettings().frameRate);
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => undefined);
        }
        setReady(true);
      } catch (e) {
        const name = (e as DOMException).name;
        setError(
          name === "NotAllowedError"
            ? "沒有相機權限。請到 iPhone「設定 › Safari › 相機」允許，或改用「上傳影片」。"
            : "無法開啟相機，請改用「上傳影片」。",
        );
      }
    })();
    return () => {
      cancelled = true;
      recorderRef.current?.state === "recording" && recorderRef.current.stop();
      streamRef.current?.getTracks().forEach((t) => t.stop());
      void wakeLockRef.current?.release().catch(() => undefined);
    };
  }, []);

  useEffect(() => {
    if (!recording) return;
    const started = performance.now();
    const timer = setInterval(() => {
      const s = (performance.now() - started) / 1000;
      setElapsed(s);
      if (s >= MAX_RECORDING_SECONDS) recorderRef.current?.stop();
    }, 100);
    return () => clearInterval(timer);
  }, [recording]);

  const start = async () => {
    const stream = streamRef.current;
    if (!stream) return;
    const mimeType = pickMimeType();
    if (typeof MediaRecorder === "undefined") {
      setError("這個瀏覽器不支援錄影，請改用「上傳影片」。");
      return;
    }
    const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 12_000_000 });
    const chunks: Blob[] = [];
    recorder.ondataavailable = (e) => e.data.size > 0 && chunks.push(e.data);
    recorder.onstop = () => {
      setRecording(false);
      void wakeLockRef.current?.release().catch(() => undefined);
      const blob = new Blob(chunks, { type: recorder.mimeType || mimeType || "video/mp4" });
      if (blob.size === 0) {
        setError("沒有錄到畫面，請再試一次。");
        return;
      }
      streamRef.current?.getTracks().forEach((t) => t.stop());
      onFinished(blob, frameRate);
    };
    recorderRef.current = recorder;
    recorder.start(250);
    setElapsed(0);
    setRecording(true);
    try {
      wakeLockRef.current = await (navigator as unknown as { wakeLock?: { request: (t: "screen") => Promise<{ release: () => Promise<void> }> } }).wakeLock?.request("screen");
    } catch {
      /* 螢幕常亮不是必要功能 */
    }
  };

  const stop = () => recorderRef.current?.state === "recording" && recorderRef.current.stop();

  return (
    <div class="capture">
      <video ref={videoRef} class="capture-video" playsInline muted autoPlay />
      <div class="capture-guide" aria-hidden="true">
        <div class="guide-line" />
        <div class="guide-frame" />
        <p class="guide-text">全身與球桿都在框內・手機固定在手的高度・後方機位對準目標線</p>
      </div>

      <div class="capture-top">
        <a class="icon-button dark" href="#/" aria-label="關閉" onClick={(e) => recording && e.preventDefault()}>
          <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
        </a>
        <span class="pill">{setup.club}・{cameraAngleLabel[setup.cameraAngle]}</span>
        {frameRate ? <span class="pill">{Math.round(frameRate)} fps</span> : <span />}
      </div>

      {error && <p class="capture-error" role="alert">{error}</p>}

      <div class="capture-bottom">
        {recording && (
          <span class="pill mono">
            {elapsed.toFixed(1)} / {MAX_RECORDING_SECONDS} 秒
          </span>
        )}
        <button
          type="button"
          class={`record ${recording ? "is-recording" : ""}`}
          aria-label={recording ? "停止錄影" : "開始錄影"}
          disabled={!ready}
          onClick={recording ? stop : start}
        >
          <span />
        </button>
        <p class="pill">{recording ? "揮桿吧，收桿後按停止" : "按下後開始錄影"}</p>
      </div>
    </div>
  );
}
