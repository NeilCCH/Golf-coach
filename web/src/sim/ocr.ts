import { isLabelWord, mergeWordSets, parseSimWords, type OcrParseResult, type OcrWord } from "./ocrParse";
import { prepareForOcr } from "./ocrImage";

/**
 * 在手機本機辨識模擬器畫面的文字（Tesseract，不用網路、不用 API）。
 * 第一次使用要下載約 7 MB 的辨識引擎與英文字型資料，之後離線也能用。
 */
const base = import.meta.env.BASE_URL;

type Worker = Awaited<ReturnType<typeof import("tesseract.js")["createWorker"]>>;
let workerPromise: Promise<Worker> | undefined;

async function getWorker(): Promise<Worker> {
  workerPromise ??= (async () => {
    const { createWorker, OEM } = await import("tesseract.js");
    return createWorker("eng", OEM.LSTM_ONLY, {
      workerPath: `${base}ocr/worker.min.js`,
      corePath: `${base}ocr/`,
      langPath: `${base}ocr/lang`,
      gzip: true,
      workerBlobURL: false,
    });
  })();
  try {
    return await workerPromise;
  } catch (e) {
    workerPromise = undefined;
    throw e;
  }
}

const NUMBERISH = /\d/;

/** 辨識一張圖片，回傳每個字的位置（給 parseSimWords） */
export async function recognizeWords(image: Blob): Promise<OcrWord[]> {
  const worker = await getWorker();
  const prepared = await prepareForOcr(image);
  // 儀表板式畫面用「零散文字」模式最準；再用一般模式補漏，兩次結果合併
  const passes: OcrWord[][] = [];
  for (const psm of ["11", "3"]) {
    await worker.setParameters({ tessedit_pageseg_mode: psm as never });
    const { data } = await worker.recognize(prepared, {}, { blocks: true });
    const words: OcrWord[] = [];
    let line = 0;
    for (const block of data.blocks ?? []) {
      for (const para of block.paragraphs) {
        for (const l of para.lines) {
          for (const w of l.words) {
            // 數字和可能的標籤即使信心分數低也留著（配對時還會檢查數值範圍）
            if (w.confidence < 30 && !NUMBERISH.test(w.text) && !isLabelWord(w.text)) continue;
            words.push({ text: w.text, x0: w.bbox.x0, y0: w.bbox.y0, x1: w.bbox.x1, y1: w.bbox.y1, line });
          }
          line++;
        }
      }
    }
    passes.push(words);
  }
  return mergeWordSets(passes[0], passes[1]);
}

/** 本機讀一張模擬器照片或截圖 */
export async function readSimPhotoLocally(image: Blob): Promise<OcrParseResult> {
  return parseSimWords(await recognizeWords(image));
}
