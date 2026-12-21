import { playbackTimeScale, type ShotRecord, type SwingMetrics } from "../types";
import { extractPose } from "./poseExtractor";
import { analyzeSwing } from "./swingAnalyzer";

/** 從影片檔分析一支揮桿（姿勢偵測＋數據計算）。 */
export async function analyzeShotVideo(shot: ShotRecord, blob: Blob, onProgress?: (p: number) => void): Promise<SwingMetrics> {
  // 已知錄影影格率時照實際影格率取樣，避免重複分析同一格
  const samplesPerSecond = shot.recordedFrameRate ? Math.min(60, Math.round(shot.recordedFrameRate)) : 60;
  const sequence = await extractPose(blob, { samplesPerSecond, onProgress, from: shot.clip?.start, to: shot.clip?.end });
  return analyzeSwing(sequence, playbackTimeScale[shot.playbackSpeed]);
}
