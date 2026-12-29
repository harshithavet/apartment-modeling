/// <reference types="vite/client" />
const MAX_SIDE = 2400;
const MAX_BYTES = 1_800_000;

async function pdfPage(file: File): Promise<HTMLCanvasElement> {
  // Loaded only when someone picks a PDF, because it is large.
  const [pdfjs, worker] = await Promise.all([import("pdfjs-dist"), import("pdfjs-dist/build/pdf.worker.min.mjs?url")]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  try {
    const pdf = await task.promise;
    let n = 1;
    if (pdf.numPages > 1) n = Number(prompt(`This PDF has ${pdf.numPages} pages. Which one is the floor plan?`, "1"));
    if (!Number.isInteger(n) || n < 1 || n > pdf.numPages) throw new Error("No page chosen.");
    const page = await pdf.getPage(n);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: MAX_SIDE / Math.max(base.width, base.height) });
    const canvas = Object.assign(document.createElement("canvas"), { width: Math.round(viewport.width), height: Math.round(viewport.height) });
    await page.render({ canvas, viewport }).promise;
    return canvas;
  } finally {
    await task.destroy();
  }
}

/** Opens an image or PDF page on a white background. */
export async function openPicture(file: File): Promise<HTMLCanvasElement> {
  const isPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
  const source = isPdf ? await pdfPage(file) : await createImageBitmap(file).catch(() => {
    throw new Error("That file can't be opened. Try a PNG, JPG or PDF.");
  });
  const k = Math.min(1, MAX_SIDE / Math.max(source.width, source.height));
  const canvas = Object.assign(document.createElement("canvas"), { width: Math.max(1, Math.round(source.width * k)), height: Math.max(1, Math.round(source.height * k)) });
  const g = canvas.getContext("2d")!;
  g.fillStyle = "#fff"; // JPEG has no transparency
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/** Makes a JPEG of all or part of a picture, small enough to store. */
export async function toJpeg(source: HTMLCanvasElement, crop = { x: 0, y: 0, width: source.width, height: source.height }): Promise<Blob> {
  for (let quality = 0.88, k = 1; quality > 0.35; quality -= 0.12, k *= 0.85) {
    const canvas = Object.assign(document.createElement("canvas"), { width: Math.max(1, Math.round(crop.width * k)), height: Math.max(1, Math.round(crop.height * k)) });
    canvas.getContext("2d")!.drawImage(source, crop.x, crop.y, crop.width, crop.height, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", quality));
    if (!blob) break;
    if (blob.size <= MAX_BYTES) return blob;
  }
  throw new Error("That picture couldn't be made small enough to store. Try a smaller one.");
}
