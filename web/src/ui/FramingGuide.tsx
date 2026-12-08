import { FRAME_GUIDE, SILHOUETTE, type FramingResult } from "../capture/framing";
import type { CameraAngle, Handedness } from "../types";

interface Props {
  angle: CameraAngle;
  handedness: Handedness;
  /** 還沒有 AI 判斷時為 undefined，只顯示建議框 */
  framing?: FramingResult;
  /** AI 取景模型的狀態 */
  aiState: "loading" | "ready" | "off";
  recording: boolean;
}

/**
 * 擊球準備姿勢的身體形狀（右手打者）。這些形狀疊在一起後，
 * 由 SVG 濾鏡只描出外輪廓，畫面上看起來就是一個人形外框。
 */
function Body({ angle }: { angle: CameraAngle }) {
  if (angle === "faceOn") {
    // 正面：人面向鏡頭，雙腳與肩同寬略寬，手與球桿在兩腿之間，目標在畫面右側
    return (
      <g stroke-linecap="round" stroke-linejoin="round">
        <ellipse cx="58" cy="17" rx="10" ry="12" />
        <path d="M54 26 L62 26 L63 34 L53 34 Z" />
        <path d="M36 40 Q58 31 80 40 L76 66 Q72 82 70 94 L46 94 Q44 82 40 66 Z" />
        <path d="M39 42 L45 76 L56 108 M77 42 L71 76 L60 108" stroke-width="9" fill="none" />
        <circle cx="58" cy="110" r="6.5" />
        <path d="M45 90 L71 90 L74 104 L42 104 Z" />
        <path d="M46 100 L37 146 L30 186 M70 100 L80 146 L86 186" stroke-width="13" fill="none" />
        <path d="M30 189 L20 191 M86 189 L96 191" stroke-width="8" fill="none" />
        <path d="M58 112 L60 168" stroke-width="2.6" fill="none" />
      </g>
    );
  }
  // 後方（沿目標線）：鏡頭在打者背後，人在左、彎腰面向右邊的球
  return (
    <g stroke-linecap="round" stroke-linejoin="round">
      <ellipse cx="66" cy="28" rx="10" ry="12" transform="rotate(24 66 28)" />
      <path d="M68 36 Q72 38 72 41 L70 42 Z" />
      <path d="M56 40 L64 42 L62 52 L54 50 Z" />
      <path d="M50 44 Q62 42 70 56 Q66 76 58 98 L28 104 Q22 100 26 90 Q36 64 50 44 Z" />
      <path d="M64 54 L66 82 L72 108" stroke-width="11" fill="none" />
      <circle cx="72" cy="110" r="6.5" />
      <path d="M30 98 L56 96 L54 110 L28 112 Z" />
      <path d="M36 106 L50 148 L44 186" stroke-width="17" fill="none" />
      <path d="M46 106 L58 146 L58 182" stroke-width="13" fill="none" />
      <path d="M40 189 L60 191 M54 184 L72 186" stroke-width="9" fill="none" />
      <path d="M70 104 L102 180" stroke-width="2.6" fill="none" />
    </g>
  );
}

/** 球的位置：圓圈加箭頭指向目標方向 */
function BallMarker({ angle }: { angle: CameraAngle }) {
  const [cx, cy] = angle === "faceOn" ? [60, 180] : [112, 186];
  // 後方機位：目標在畫面深處（箭頭朝上）；正面：目標在畫面右側
  const arrow =
    angle === "faceOn"
      ? `M${cx - 6} ${cy} H${cx + 6} M${cx + 2} ${cy - 4} L${cx + 6} ${cy} L${cx + 2} ${cy + 4}`
      : `M${cx} ${cy + 6} V${cy - 6} M${cx - 4} ${cy - 2} L${cx} ${cy - 6} L${cx + 4} ${cy - 2}`;
  return (
    <g class="framing-ball">
      <circle cx={cx} cy={cy} r="11" />
      <path d={arrow} />
    </g>
  );
}

export function FramingGuide({ angle, handedness, framing, aiState, recording }: Props) {
  const good = framing?.status === "good";
  const zone = FRAME_GUIDE.swingZone;
  const sil = FRAME_GUIDE.silhouette;
  const vb = SILHOUETTE[angle].viewBox;
  const mirror = handedness === "left";
  const pct = (n: number) => Math.round(n * 1000) / 10;
  const armX = 0.09;
  const armY = 0.05;
  const brackets = [
    `M${pct(zone.left)} ${pct(zone.top + armY)} V${pct(zone.top)} H${pct(zone.left + armX)}`,
    `M${pct(zone.right - armX)} ${pct(zone.top)} H${pct(zone.right)} V${pct(zone.top + armY)}`,
    `M${pct(zone.right)} ${pct(zone.bottom - armY)} V${pct(zone.bottom)} H${pct(zone.right - armX)}`,
    `M${pct(zone.left + armX)} ${pct(zone.bottom)} H${pct(zone.left)} V${pct(zone.bottom - armY)}`,
  ].join(" ");

  let text: string;
  if (recording) text = "錄影中・揮完收桿再按停止";
  else if (framing) text = framing.message;
  else if (aiState === "loading") text = "AI 取景載入中…先對著人形框站好";
  else text = "站進人形框・全身與球桿都在框內";

  return (
    <div class={`framing ${good ? "is-good" : ""} ${recording ? "is-recording" : ""}`}>
      <svg class="framing-lines" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        <path d={brackets} class="framing-brackets" vector-effect="non-scaling-stroke" />
      </svg>

      <svg
        class="framing-silhouette"
        style={{ top: `${pct(sil.top)}%`, height: `${pct(sil.bottom - sil.top)}%` }}
        viewBox={`${vb.x} 0 ${vb.width} ${vb.height}`}
        preserveAspectRatio="xMidYMax meet"
        aria-hidden="true"
      >
        <defs>
          {/* 把身體形狀加粗後挖掉原形，只留外輪廓 */}
          <filter id="outline" x="-10%" y="-10%" width="120%" height="120%">
            <feMorphology in="SourceAlpha" operator="dilate" radius="1.4" result="thick" />
            <feComposite in="thick" in2="SourceAlpha" operator="out" result="edge" />
            <feFlood class="framing-edge-color" result="color" />
            <feComposite in="color" in2="edge" operator="in" result="line" />
            <feFlood flood-color="#ffffff" flood-opacity="0.14" result="fillColor" />
            <feComposite in="fillColor" in2="SourceAlpha" operator="in" result="fill" />
            <feMerge>
              <feMergeNode in="fill" />
              <feMergeNode in="line" />
            </feMerge>
          </filter>
        </defs>
        <g transform={mirror ? `translate(${2 * vb.x + vb.width} 0) scale(-1 1)` : undefined}>
          <g filter="url(#outline)" fill="#000" stroke="#000">
            <Body angle={angle} />
          </g>
          <BallMarker angle={angle} />
        </g>
      </svg>

      <p class="framing-status" role="status" aria-live="polite">
        <span class="framing-dot" />
        {text}
      </p>
      {framing && !recording && (
        <div class="framing-meter" aria-hidden="true">
          <span style={{ width: `${Math.round(framing.score * 100)}%` }} />
        </div>
      )}
    </div>
  );
}
