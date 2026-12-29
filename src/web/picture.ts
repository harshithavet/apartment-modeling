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

/** Turns an image or PDF into a JPEG small enough to store. */
export async function toPicture(file: File): Promise<{ blob: Blob; ratio: number }> {
  const isPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
  const source = isPdf ? await pdfPage(file) : await createImageBitmap(file).catch(() => {
    throw new Error("That file can't be opened. Try a PNG, JPG or PDF.");
  });
  let side = Math.min(MAX_SIDE, Math.max(source.width, source.height));
  for (let quality = 0.88; ; quality -= 0.12, side *= 0.85) {
    const k = side / Math.max(source.width, source.height);
    const canvas = Object.assign(document.createElement("canvas"), { width: Math.max(1, Math.round(source.width * k)), height: Math.max(1, Math.round(source.height * k)) });
    const g = canvas.getContext("2d")!;
    g.fillStyle = "#fff"; // JPEG has no transparency
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.drawImage(source, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", quality));
    if (!blob) throw new Error("That picture couldn't be processed.");
    if (blob.size <= MAX_BYTES) return { blob, ratio: source.width / source.height };
    if (quality < 0.4) throw new Error("That picture is too detailed to store. Try a smaller one.");
  }
}
