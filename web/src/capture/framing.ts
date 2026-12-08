/**
 * 取景建議框的幾何（以「螢幕上看到的畫面」為準，0–1，原點左上、y 向下）。
 * 揮桿時球桿會高過頭、甩到身體兩側，所以人只佔畫面高度約一半，上方與兩側留給揮桿弧線。
 */
export const FRAME_GUIDE = {
  /** 揮桿空間：上桿頂點與收桿都要在這個範圍內 */
  swingZone: { top: 0.13, bottom: 0.8, left: 0.08, right: 0.92 },
  /** 人形剪影的頭頂與腳底 */
  silhouette: { top: 0.33, bottom: 0.77 },
  /** 腳底應該踩的地面線（留在錄影鍵上方，腳才不會被按鈕擋住） */
  groundLine: 0.76,
};

/** 鼻子到腳踝的高度佔畫面的合理範圍 */
const SIZE_MIN = 0.3;
const SIZE_MAX = 0.56;
const SIZE_IDEAL = (SIZE_MIN + SIZE_MAX) / 2;
/** 腳踝的合理高度範圍 */
const FEET_MIN = 0.66;
const FEET_MAX = 0.84;
/** 身體中心可以偏離畫面中線的距離 */
const CENTER_TOLERANCE = 0.13;
const MIN_CONFIDENCE = 0.5;

export interface ScreenPoint {
  x: number;
  y: number;
  confidence: number;
}

export interface FramingInput {
  nose?: ScreenPoint;
  leftHip?: ScreenPoint;
  rightHip?: ScreenPoint;
  leftAnkle?: ScreenPoint;
  rightAnkle?: ScreenPoint;
}

export type FramingStatus =
  | "noPerson"
  | "feetOut"
  | "tooClose"
  | "tooFar"
  | "moveLeft"
  | "moveRight"
  | "tooHigh"
  | "tooLow"
  | "good";

export interface FramingResult {
  status: FramingStatus;
  message: string;
  /** 0–1，越接近理想位置越高，給進度條用 */
  score: number;
}

const MESSAGES: Record<FramingStatus, string> = {
  noPerson: "看不到人，請站進框內",
  feetOut: "腳沒有入鏡，手機往後退一點",
  tooClose: "太近了，手機往後退 1–2 步",
  tooFar: "太遠了，手機往前靠近一點",
  moveLeft: "人往畫面左邊移一點",
  moveRight: "人往畫面右邊移一點",
  tooHigh: "人在畫面太上面，手機往下壓低一點",
  tooLow: "腳太靠近畫面底部，手機往上抬一點",
  good: "位置完美，可以開始錄影",
};

function seen(p?: ScreenPoint): p is ScreenPoint {
  return !!p && p.confidence >= MIN_CONFIDENCE && Number.isFinite(p.x) && Number.isFinite(p.y);
}

function average(points: (ScreenPoint | undefined)[]): ScreenPoint | undefined {
  const ok = points.filter(seen);
  if (ok.length === 0) return undefined;
  return {
    x: ok.reduce((s, p) => s + p.x, 0) / ok.length,
    y: ok.reduce((s, p) => s + p.y, 0) / ok.length,
    confidence: Math.min(...ok.map((p) => p.confidence)),
  };
}

/** 依照偵測到的關節，判斷人在畫面中的位置是否適合拍揮桿。 */
export function evaluateFraming(input: FramingInput, targetX = 0.5): FramingResult {
  const result = (status: FramingStatus, score: number): FramingResult => ({
    status,
    message: MESSAGES[status],
    score: Math.max(0, Math.min(1, score)),
  });

  const nose = seen(input.nose) ? input.nose : undefined;
  const hips = average([input.leftHip, input.rightHip]);
  const ankles = average([input.leftAnkle, input.rightAnkle]);
  if (!nose || !hips) return result("noPerson", 0);
  if (!ankles || ankles.y > 1) return result("feetOut", 0.15);

  const size = ankles.y - nose.y;
  if (size > SIZE_MAX) return result("tooClose", 0.3);
  if (size < SIZE_MIN) return result("tooFar", 0.3);

  const offset = hips.x - targetX;
  if (offset > CENTER_TOLERANCE) return result("moveLeft", 0.55);
  if (offset < -CENTER_TOLERANCE) return result("moveRight", 0.55);

  if (ankles.y < FEET_MIN) return result("tooHigh", 0.65);
  if (ankles.y > FEET_MAX) return result("tooLow", 0.65);

  const sizeError = Math.abs(size - SIZE_IDEAL) / (SIZE_MAX - SIZE_IDEAL);
  const centerError = Math.abs(offset) / CENTER_TOLERANCE;
  const feetError = Math.abs(ankles.y - FRAME_GUIDE.groundLine) / (FEET_MAX - FEET_MIN);
  return result("good", 1 - 0.15 * ((sizeError + centerError + feetError) / 3));
}

/** 剪影的座標系（viewBox）與髖部位置，取景判斷用同一組數字，畫面才會對得上 */
export const SILHOUETTE = {
  downTheLine: { viewBox: { x: 8, width: 124, height: 200 }, hipX: 34 },
  faceOn: { viewBox: { x: 0, width: 120, height: 200 }, hipX: 58 },
} as const;

/**
 * 剪影髖部在螢幕上的水平位置（0–1）。後方機位時人站在球的一側，不在畫面正中間。
 * 剪影用 preserveAspectRatio="xMidYMax meet" 畫在 FRAME_GUIDE.silhouette 的高度範圍內。
 */
export function expectedHipX(
  angle: "downTheLine" | "faceOn",
  leftHanded: boolean,
  screen: { width: number; height: number },
): number {
  const { viewBox, hipX } = SILHOUETTE[angle];
  const boxHeight = (FRAME_GUIDE.silhouette.bottom - FRAME_GUIDE.silhouette.top) * screen.height;
  const scale = Math.min(boxHeight / viewBox.height, screen.width / viewBox.width);
  const offset = ((hipX - (viewBox.x + viewBox.width / 2)) * scale) / screen.width;
  return 0.5 + (leftHanded ? -offset : offset);
}

/**
 * 影片用 object-fit: cover 顯示時，把影片座標（0–1）換成螢幕上看到的座標（0–1）。
 * 被裁掉的部分會落在 0–1 之外。
 */
export function videoToScreen(
  point: { x: number; y: number },
  video: { width: number; height: number },
  screen: { width: number; height: number },
): { x: number; y: number } {
  const scale = Math.max(screen.width / video.width, screen.height / video.height);
  const shownWidth = video.width * scale;
  const shownHeight = video.height * scale;
  return {
    x: (point.x * shownWidth - (shownWidth - screen.width) / 2) / screen.width,
    y: (point.y * shownHeight - (shownHeight - screen.height) / 2) / screen.height,
  };
}
