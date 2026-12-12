/**
 * 辨識前先整理圖片：模擬器畫面多半是深色背景、灰色小字，直接辨識會漏掉標籤。
 * 1. 放大到寬約 2000 px（小字才辨識得出來）
 * 2. 轉灰階；背景偏暗就反白成白底黑字
 * 3. 拉高對比（取 2%–98% 亮度拉滿）
 */
export async function prepareForOcr(image: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(image);
  const scale = Math.min(3, Math.max(1, 2000 / bitmap.width));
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
  ctx.putImageData(img, 0, 0);
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("圖片處理失敗"))), "image/png"));
}
