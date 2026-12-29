export function resized(source: HTMLCanvasElement, longest: number): HTMLCanvasElement {
  const k = longest / Math.max(source.width, source.height);
  const c = Object.assign(document.createElement("canvas"), { width: Math.max(1, Math.round(source.width * k)), height: Math.max(1, Math.round(source.height * k)) });
  const g = c.getContext("2d", { willReadFrequently: true })!;
  g.imageSmoothingQuality = "high";
  g.drawImage(source, 0, 0, c.width, c.height);
  return c;
}

/** Reads the text in a picture. Runs in the browser, so the picture isn't sent anywhere. */
export async function readText(picture: HTMLCanvasElement): Promise<string> {
  const { createWorker, OEM, PSM } = await import("tesseract.js");
  const base = `${location.origin}/ocr`;
  const worker = await createWorker("eng", OEM.LSTM_ONLY, { workerPath: `${base}/worker.min.js`, corePath: base, langPath: base, workerBlobURL: false });
  try {
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT, user_defined_dpi: "300" });
    return (await worker.recognize(resized(picture, 3000))).data.text;
  } finally {
    await worker.terminate();
  }
}
