import { useId } from "preact/hooks";
import { clubKindOf, type ClubArtKind } from "../clubs";

/** 去背風格的球桿插圖：握把在右上，桿頭在左下。沒有外框，直接放在背景上。 */
export function ClubArt({ club, size = 96 }: { club: string; size?: number }) {
  const kind = clubKindOf(club);
  // 每張圖各自的漸層 id：同一頁有好幾張、其中一張被隱藏（列印時）也不會互相引用
  const id = `ca${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  return (
    <svg class="club-art" width={size} height={size * (160 / 120)} viewBox="0 0 120 160" aria-hidden="true">
      <defs>
        <linearGradient id={`${id}-steel`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="#eef1f5" />
          <stop offset=".55" stop-color="#b9c0cb" />
          <stop offset="1" stop-color="#8b94a3" />
        </linearGradient>
        <linearGradient id={`${id}-carbon`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="#4a5468" />
          <stop offset=".5" stop-color="#1f2636" />
          <stop offset="1" stop-color="#0f141e" />
        </linearGradient>
        <linearGradient id={`${id}-shaft`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stop-color="#7f8899" />
          <stop offset=".5" stop-color="#dfe3ea" />
          <stop offset="1" stop-color="#7f8899" />
        </linearGradient>
      </defs>
      <ellipse cx="44" cy="154" rx="34" ry="3.5" fill="#000" opacity=".08" />
      {/* 桿身 */}
      <line x1="94" y1="6" x2={HOSEL[kind][0]} y2={HOSEL[kind][1]} stroke={`url(#${id}-shaft)`} stroke-width="3" stroke-linecap="round" />
      {/* 握把 */}
      <line x1="94" y1="6" x2="83" y2="40" stroke="#1b2130" stroke-width="7.5" stroke-linecap="round" />
      <line x1="92.6" y1="10" x2="84.8" y2="34" stroke="#3a4356" stroke-width="1.4" stroke-linecap="round" />
      {heads(id)[kind]}
    </svg>
  );
}

const HOSEL: Record<ClubArtKind, [number, number]> = {
  driver: [56, 120], wood: [52, 126], hybrid: [50, 130], iron: [47, 128], wedge: [46, 126],
};

const heads = (id: string): Record<ClubArtKind, preact.JSX.Element> => ({
  driver: (
    <g>
      <path d="M53 118 L60 124 L58 128 L51 123 Z" fill="#2a3244" />
      <path d="M8 132 C8 114 34 108 52 118 C64 125 64 144 50 150 C34 156 10 152 8 132 Z" fill={`url(#${id}-carbon)`} />
      <path d="M14 126 C20 116 40 114 52 121" fill="none" stroke="#7b869b" stroke-width="1.6" stroke-linecap="round" />
      <path d="M50 150 C56 147 60 140 59 133" fill="none" stroke="#aab2c0" stroke-width="1.4" stroke-linecap="round" />
    </g>
  ),
  wood: (
    <g>
      <path d="M49 124 L56 130 L54 133 L47 128 Z" fill="#2a3244" />
      <path d="M14 138 C14 124 34 120 48 127 C58 132 58 146 46 150 C32 154 14 152 14 138 Z" fill={`url(#${id}-carbon)`} />
      <path d="M19 133 C25 125 39 124 48 129" fill="none" stroke="#7b869b" stroke-width="1.4" stroke-linecap="round" />
      <path d="M46 150 C51 148 55 143 55 137" fill="none" stroke="#aab2c0" stroke-width="1.3" stroke-linecap="round" />
    </g>
  ),
  hybrid: (
    <g>
      <path d="M47 128 L54 133 L52 137 L45 132 Z" fill="#2a3244" />
      <path d="M17 142 C18 132 34 128 47 132 C55 135 55 147 45 150 C34 153 16 152 17 142 Z" fill={`url(#${id}-carbon)`} />
      <path d="M22 138 C28 132 39 131 47 134" fill="none" stroke="#7b869b" stroke-width="1.3" stroke-linecap="round" />
      <path d="M45 150 C49 149 52 145 52 141" fill="none" stroke="#c9cfd8" stroke-width="1.6" stroke-linecap="round" />
    </g>
  ),
  iron: (
    <g>
      <path d="M44 124 L50 127 L49 138 L44 136 Z" fill="#8b94a3" />
      <path d="M44 132 L51 136 L50 150 Q49 154 44 154 L16 153 Q9 152 9 145 L10 136 Q11 130 18 130 Z" fill={`url(#${id}-steel)`} stroke="#7d8696" stroke-width="1" />
      <path d="M14 140 L45 141 M14 144 L46 145 M14 148 L46 149" stroke="#8d96a5" stroke-width=".9" />
      <path d="M18 132 L44 134" stroke="#fff" stroke-width="1" opacity=".8" />
    </g>
  ),
  wedge: (
    <g>
      <path d="M43 121 L49 124 L48 136 L43 134 Z" fill="#8b94a3" />
      <path d="M43 130 L50 134 L50 150 Q49 154 44 154 L17 153 Q8 152 8 143 L9 131 Q10 123 19 124 Z" fill={`url(#${id}-steel)`} stroke="#7d8696" stroke-width="1" />
      <path d="M13 133 L45 137 M13 137 L45 141 M13 141 L46 145 M13 145 L46 149" stroke="#8d96a5" stroke-width=".9" />
      <path d="M19 126 L43 132" stroke="#fff" stroke-width="1" opacity=".8" />
    </g>
  ),
});
