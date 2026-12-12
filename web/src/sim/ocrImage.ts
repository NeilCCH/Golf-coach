/**
 * 辨識前先整理圖片：模擬器畫面多半是深色背景、灰色小字，直接辨識會漏掉標籤。
 * 1. 放大到寬約 2000 px（小字才辨識得出來）
 * 2. 轉灰階；背景偏暗就反白成白底黑字
 * 3. 拉高對比（取 2%–98% 亮度拉滿）
 */
export async function prepareForOcr(image: Blob, targetWidth = 2000, binarize = false): Promise<Blob> {
  const bitmap = await createImageBitmap(image);
  const scale = Math.min(3, Math.max(1, targetWidth / bitmap.width));
  const w = Math.round(bitmap.width * scale);
  const h = Math.round(bitmap.height * scale);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();
  const img = ctx.getImageData(0, 0, w, h);
  const px = img.data;
  const gray = new Uint8ClampedArray(w * h);
  const hist = new Array<number>(256).fill(0);
  let sum = 0;
  for (let i = 0, j = 0; i < px.length; i += 4, j++) {
    // 取最亮的色版：彩色數字（綠、黃、紅）在深色背景上才不會變暗
    const g = Math.max(px[i], px[i + 1], px[i + 2]);
    gray[j] = g;
    hist[g]++;
    sum += g;
  }
  const invert = sum / gray.length < 128;
  const pct = (p: number) => {
    let acc = 0;
    for (let v = 0; v < 256; v++) {
      acc += hist[v];
      if (acc >= p * gray.length) return v;
    }
    return 255;
  };
  const lo = pct(0.02);
  const hi = Math.max(lo + 1, pct(0.98));
  for (let i = 0, j = 0; i < px.length; i += 4, j++) {
    let v = ((gray[j] - lo) * 255) / (hi - lo);
    if (invert) v = 255 - v;
    px[i] = px[i + 1] = px[i + 2] = v;
    px[i + 3] = 255;
  }
  if (binarize) binarizeInPlace(px, w, h);
  ctx.putImageData(img, 0, 0);
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("圖片處理失敗"))), "image/png"));
}

/** 每個像素周圍 r 範圍的平均（積分圖） */
function boxMean(g: Float32Array, w: number, h: number, r: number): Float32Array {
  const I = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += g[y * w + x];
      I[(y + 1) * (w + 1) + x + 1] = I[y * (w + 1) + x + 1] + row;
    }
  }
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
      out[y * w + x] = (I[y1 * (w + 1) + x1] - I[y0 * (w + 1) + x1] - I[y1 * (w + 1) + x0] + I[y0 * (w + 1) + x0]) / ((x1 - x0) * (y1 - y0));
    }
  }
  return out;
}

/**
 * 局部門檻黑白化：比周圍暗一截的才算字。翻拍螢幕時光線不均、標籤是淺灰小字，
 * 整張一起拉對比會被吃掉，用這種方式才認得出來。先輕微模糊，壓掉螢幕摩爾紋。
 */
function binarizeInPlace(px: Uint8ClampedArray, w: number, h: number) {
  let g: Float32Array = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) g[i] = px[i * 4];
  g = boxMean(g, w, h, 1);
  const mean = boxMean(g, w, h, 10);
  for (let i = 0; i < w * h; i++) {
    const v = g[i] < mean[i] - 8 ? 0 : 255;
    px[i * 4] = px[i * 4 + 1] = px[i * 4 + 2] = v;
  }
}
