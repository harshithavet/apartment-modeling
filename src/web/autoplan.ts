import { chooseScale, readPrinted } from "../core/planscale.ts";
import { readPlan } from "../core/readplan.ts";
import type { Opening, Wall } from "../core/schema.ts";

export type AutoPlan = {
  /** The part of the picture worth keeping, in picture pixels. */
  crop: { x: number; y: number; width: number; height: number };
  /** The rest is in inches, with the outer corner of the walls at 0, 0. */
  background: { x: number; y: number; width: number; height: number };
  walls: Omit<Wall, "id">[];
  /** `wall` is a position in `walls`. */
  openings: (Omit<Opening, "id" | "wallId"> & { wall: number })[];
  size: { width: number; height: number };
  closed: boolean;
  /** What the scale is based on. With "none" it is only a placeholder. */
  scale: "area" | "sizes" | "doors" | "none";
  printedArea: number | null;
};

function resized(source: HTMLCanvasElement, longest: number): HTMLCanvasElement {
  const k = longest / Math.max(source.width, source.height);
  const c = Object.assign(document.createElement("canvas"), { width: Math.round(source.width * k), height: Math.round(source.height * k) });
  const g = c.getContext("2d", { willReadFrequently: true })!;
  g.imageSmoothingQuality = "high";
  g.drawImage(source, 0, 0, c.width, c.height);
  return c;
}

/** Reads the printed text. Runs in the browser, so the plan isn't sent anywhere. */
async function readText(picture: HTMLCanvasElement): Promise<string> {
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

/** Finds the walls and scale in a picture, or returns null if it can't make out any walls. */
export async function autoPlan(picture: HTMLCanvasElement): Promise<AutoPlan | null> {
  const small = resized(picture, Math.min(1600, Math.max(1200, picture.width, picture.height)));
  const { data } = small.getContext("2d")!.getImageData(0, 0, small.width, small.height);
  const lum = new Uint8Array(small.width * small.height);
  for (let i = 0; i < lum.length; i++) lum[i] = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
  const plan = readPlan({ width: small.width, height: small.height, lum });
  if (!plan) return null;

  // Without the text, door widths still give a rough scale.
  const text = await readText(picture).catch((e) => { console.warn("Text reading failed", e); return ""; });
  const printed = readPrinted(text);
  const across = Math.max(plan.box.x1 - plan.box.x0, plan.box.y1 - plan.box.y0);
  const scale = chooseScale(plan, printed) ?? { inchesPerPixel: 480 / across, from: "none" as const };

  const s = scale.inchesPerPixel;
  const { box } = plan;
  const inch = (n: number) => Math.round(n * s * 100) / 100;
  const at = ([x, y]: [number, number]): [number, number] => [inch(x - box.x0), inch(y - box.y0)];
  // Keep some surroundings, such as a balcony, but not the page's titles.
  const margin = 0.15 * Math.max(box.x1 - box.x0, box.y1 - box.y0);
  const x0 = Math.max(0, box.x0 - margin);
  const y0 = Math.max(0, box.y0 - margin);
  const x1 = Math.min(small.width, box.x1 + margin);
  const y1 = Math.min(small.height, box.y1 + margin);
  const k = picture.width / small.width;
  return {
    crop: { x: x0 * k, y: y0 * k, width: (x1 - x0) * k, height: (y1 - y0) * k },
    background: { x: inch(x0 - box.x0), y: inch(y0 - box.y0), width: inch(x1 - x0), height: inch(y1 - y0) },
    walls: plan.walls.map((w) => ({ from: at(w.from), to: at(w.to), thickness: inch(w.thickness) })),
    openings: plan.walls.flatMap((w, wall) => w.openings.map((o) => ({ ...o, wall, offset: Math.floor(o.offset * s * 100) / 100, width: Math.floor(o.width * s * 100) / 100 }))),
    size: { width: inch(box.x1 - box.x0), height: inch(box.y1 - box.y0) },
    closed: plan.area !== null,
    scale: scale.from,
    printedArea: scale.from === "area" ? printed.area : null,
  };
}
