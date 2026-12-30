import type { Pt } from "./geometry.ts";
import type { Material } from "./schema.ts";

/** Pixels as red, green, blue, alpha bytes. */
export type Picture = { width: number; height: number; data: Uint8ClampedArray };
type RGB = [number, number, number];

const hex = (c: RGB) => `#${c.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0")).join("")}`;

/** Lab, where distance roughly matches how different two colors look. */
function lab([r, g, b]: RGB): RGB {
  const [R, G, B] = [r, g, b].map((v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const [x, y, z] = [f((0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.9505), f(0.2126 * R + 0.7152 * G + 0.0722 * B), f((0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.089)];
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}
const apart = (a: RGB, b: RGB) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** The product's pixels. `plain` tells whether it stood on an even background that could be removed. */
export type Cutout = { mask: Uint8Array; plain: boolean; share: number; back: number[] };

/** Clears an even background, starting from the picture's edges so that white parts of the product stay. */
export function cutout({ width: w, height: h, data }: Picture): Cutout {
  const edge: number[] = [];
  for (let x = 0; x < w; x++) edge.push(x, (h - 1) * w + x);
  for (let y = 0; y < h; y++) edge.push(y * w, y * w + w - 1);
  const mid = [0, 1, 2].map((c) => edge.map((i) => data[i * 4 + c]).sort((a, b) => a - b)[edge.length >> 1]);
  const like = (i: number) => data[i * 4 + 3] < 20 || Math.max(Math.abs(data[i * 4] - mid[0]), Math.abs(data[i * 4 + 1] - mid[1]), Math.abs(data[i * 4 + 2] - mid[2])) <= 9;
  const matching = edge.filter(like);
  const mask = new Uint8Array(w * h).fill(1);
  if (matching.length < edge.length * 0.6) return { mask, plain: false, share: 1, back: mid };
  const stack = matching;
  for (const i of stack) mask[i] = 0;
  while (stack.length) {
    const i = stack.pop()!;
    const x = i % w;
    for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) {
      if (j >= 0 && j < w * h && mask[j] && like(j)) {
        mask[j] = 0;
        stack.push(j);
      }
    }
  }
  const left = mask.reduce((n, v) => n + v, 0) / mask.length;
  return left < 0.02 ? { mask: mask.fill(1), plain: false, share: 1, back: mid } : { mask, plain: true, share: left, back: mid };
}

/** Corners of a flat product in its photo: top left, top right, bottom right, bottom left. */
export function corners(p: Picture, c: Cutout): [Pt, Pt, Pt, Pt] {
  const { width: w, height: h } = p;
  const square = (k: number): [Pt, Pt, Pt, Pt] => [[w * k, h * k], [w * (1 - k), h * k], [w * (1 - k), h * (1 - k)], [w * k, h * (1 - k)]];
  if (!c.plain) return square(0.1);
  const { mask } = c;
  // Specks and loose threads don't count as an edge.
  const solid = (x: number, y: number, dx: number, dy: number) => {
    for (let k = 0; k < 4; k++) if (!mask[Math.min(h - 1, Math.max(0, y + dy * k)) * w + Math.min(w - 1, Math.max(0, x + dx * k))]) return false;
    return true;
  };
  type Side = { at: number; far: number }[];
  const [left, right, top, bottom]: Side[] = [[], [], [], []];
  for (let y = 0; y < h; y++) {
    let a = 0;
    let b = w - 1;
    while (a < w && !solid(a, y, 1, 0)) a++;
    while (b > a && !solid(b, y, -1, 0)) b--;
    if (a < b) { left.push({ at: y, far: a }); right.push({ at: y, far: -b - 1 }); }
  }
  for (let x = 0; x < w; x++) {
    let a = 0;
    let b = h - 1;
    while (a < h && !solid(x, a, 0, 1)) a++;
    while (b > a && !solid(x, b, 0, -1)) b--;
    if (a < b) { top.push({ at: x, far: a }); bottom.push({ at: x, far: -b - 1 }); }
  }
  /** The line hugging the outside of a side. Pale parts that faded into the background fall inside it and are ignored. */
  const hug = (side: Side): [number, number] => {
    const from = side.length * 0.08;
    const use = side.slice(Math.floor(from), Math.ceil(side.length - from));
    if (use.length < 8) return [0, side[0]?.far ?? 0];
    let line: [number, number] = [0, 0];
    let best = Infinity;
    const step = Math.max(1, Math.floor(use.length / 60));
    for (let i = 0; i < use.length; i += step) for (let j = i + Math.ceil(use.length / 3); j < use.length; j += step) {
      const m = (use[j].far - use[i].far) / (use[j].at - use[i].at);
      if (Math.abs(m) > 0.6) continue;
      const k = use[i].far - m * use[i].at;
      let cost = 0;
      for (let n = 0; n < use.length; n += step) {
        const inside = use[n].far - (m * use[n].at + k);
        cost += inside >= 0 ? Math.min(inside, w * 0.02) : Math.min(-inside * 4, w * 0.2);
      }
      if (cost < best) { best = cost; line = [m, k]; }
    }
    return line;
  };
  const [L, R0, T, B0] = [left, right, top, bottom].map(hug);
  const R: [number, number] = [-R0[0], -R0[1]];
  const B: [number, number] = [-B0[0], -B0[1]];
  const meet = (v: [number, number], u: [number, number]): Pt => {
    const y = (u[0] * v[1] + u[1]) / (1 - u[0] * v[0]);
    return [Math.min(w, Math.max(0, v[0] * y + v[1])), Math.min(h, Math.max(0, y))];
  };
  const found: [Pt, Pt, Pt, Pt] = [meet(L, T), meet(R, T), meet(R, B), meet(L, B)];
  const wide = found[1][0] - found[0][0];
  const high = found[3][1] - found[0][1];
  return wide > w * 0.1 && high > h * 0.1 && found.flat().every(Number.isFinite) ? found : square(0.05);
}

/** How completely the product fills the four corners. Close to 1 for a rug seen from above. */
export function filled(p: Picture, c: Cutout, q: Pt[]): number {
  let area = 0;
  q.forEach(([x, y], k) => { const [u, v] = q[(k + 1) % q.length]; area += x * v - u * y; });
  return c.plain ? (c.share * p.width * p.height) / Math.max(1, Math.abs(area) / 2) : 0;
}

/** Straightens the area between four corners into an upright picture. */
export function flatten(p: Picture, [a, b, c, d]: [Pt, Pt, Pt, Pt], width: number, height: number): Picture {
  // The transform that takes the unit square to the four corners.
  const [dx1, dy1, dx2, dy2] = [b[0] - c[0], b[1] - c[1], d[0] - c[0], d[1] - c[1]];
  const [sx, sy] = [a[0] - b[0] + c[0] - d[0], a[1] - b[1] + c[1] - d[1]];
  const det = dx1 * dy2 - dx2 * dy1 || 1e-9;
  const g = (sx * dy2 - dx2 * sy) / det;
  const k = (dx1 * sy - sx * dy1) / det;
  const m = [b[0] - a[0] + g * b[0], d[0] - a[0] + k * d[0], a[0], b[1] - a[1] + g * b[1], d[1] - a[1] + k * d[1], a[1]];
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const [u, v] = [(x + 0.5) / width, (y + 0.5) / height];
    const z = g * u + k * v + 1;
    const X = Math.min(p.width - 1.001, Math.max(0, (m[0] * u + m[1] * v + m[2]) / z - 0.5));
    const Y = Math.min(p.height - 1.001, Math.max(0, (m[3] * u + m[4] * v + m[5]) / z - 0.5));
    const [x0, y0] = [Math.floor(X), Math.floor(Y)];
    const [fx, fy] = [X - x0, Y - y0];
    const at = (y0 * p.width + x0) * 4;
    for (let c = 0; c < 3; c++) {
      const top = p.data[at + c] * (1 - fx) + p.data[at + 4 + c] * fx;
      const low = p.data[at + p.width * 4 + c] * (1 - fx) + p.data[at + p.width * 4 + 4 + c] * fx;
      data[(y * width + x) * 4 + c] = top * (1 - fy) + low * fy;
    }
    data[(y * width + x) * 4 + 3] = 255;
  }
  return { width, height, data };
}

/** The product's main color, and a clearly different one from its legs or trim if there is one. */
export function colors(p: Picture, c: Cutout): { main: string; accent?: string } {
  const { width: w, height: h, data } = p;
  type Dot = { rgb: RGB; lab: RGB; low: boolean };
  const rows = Array.from({ length: h }, (_, y) => c.mask.subarray(y * w, y * w + w).some(Boolean));
  const [y0, y1] = [rows.indexOf(true), rows.lastIndexOf(true)];
  let dots: Dot[] = [];
  const step = Math.max(1, Math.floor(Math.sqrt((w * h) / 12_000)));
  // Without a plain background, only the middle is likely to be the product.
  const [mx, my] = c.plain ? [0, 0] : [w * 0.28, h * 0.3];
  for (let y = Math.ceil(my); y < h - my; y += step) for (let x = Math.ceil(mx); x < w - mx; x += step) {
    const i = y * w + x;
    if (!c.mask[i]) continue;
    // Pixels on the outline are mixed with the background.
    if (c.plain && [i - 2, i + 2, i - 2 * w, i + 2 * w].some((j) => !c.mask[j])) continue;
    const rgb: RGB = [data[i * 4], data[i * 4 + 1], data[i * 4 + 2]];
    dots.push({ rgb, lab: lab(rgb), low: y > y1 - (y1 - y0) * 0.2 });
  }
  // Background also shows through gaps, such as between chair legs.
  const own = dots.filter((d) => d.rgb.some((v, k) => Math.abs(v - c.back[k]) > 2));
  if (c.plain && own.length > dots.length * 0.1) dots = own;
  if (!dots.length) return { main: "#b9b4ac" };
  const groups = (list: Dot[]) => {
    const sorted = [...list].sort((a, b) => a.lab[0] - b.lab[0]);
    let centers = [0.1, 0.3, 0.5, 0.7, 0.9].map((q) => sorted[Math.floor(q * (sorted.length - 1))].lab);
    let sets: Dot[][] = [];
    for (let round = 0; round < 10; round++) {
      sets = centers.map(() => []);
      for (const d of list) sets[centers.reduce((n, m, k) => (apart(d.lab, m) < apart(d.lab, centers[n]) ? k : n), 0)].push(d);
      centers = centers.map((m, k) => (sets[k].length ? [0, 1, 2].map((q) => sets[k].reduce((n, d) => n + d.lab[q], 0) / sets[k].length) as RGB : m));
    }
    // Shades of one color belong together: compare hue more than light and shadow.
    const near = (a: RGB, b: RGB) => Math.hypot((a[0] - b[0]) * 0.45, a[1] - b[1], a[2] - b[2]) < 11;
    const out: { dots: Dot[]; lab: RGB }[] = [];
    centers.map((m, k) => ({ lab: m, dots: sets[k] })).filter((g) => g.dots.length).sort((a, b) => b.dots.length - a.dots.length).forEach((g) => {
      const home = out.find((o) => near(o.lab, g.lab));
      if (home) home.dots.push(...g.dots);
      else out.push({ lab: g.lab, dots: [...g.dots] });
    });
    return out.sort((a, b) => b.dots.length - a.dots.length);
  };
  // A little brighter than the middle, which leaves out folds and shadows.
  const shown = (g: { dots: Dot[]; lab: RGB }) => {
    const pure = g.dots.filter((d) => Math.hypot(d.lab[1] - g.lab[1], d.lab[2] - g.lab[2]) < 7);
    const list = pure.length > 5 ? pure : g.dots;
    const s = [...list].sort((a, b) => a.lab[0] - b.lab[0]).slice(Math.floor(list.length * 0.35), Math.ceil(list.length * 0.65));
    return hex([0, 1, 2].map((q) => s.reduce((n, d) => n + d.rgb[q], 0) / s.length) as RGB);
  };
  const [main] = groups(dots);
  const low = dots.filter((d) => d.low);
  // On a plain background, a pale gray patch at the bottom is the floor's shadow.
  const shadow = (m: RGB) => c.plain && Math.hypot(m[1], m[2]) < 7 && m[0] > 45;
  const accent = low.length < 12 ? undefined : groups(low).find((g) => g.dots.length > low.length * 0.08 && apart(g.lab, main.lab) > 20 && !shadow(g.lab));
  return { main: shown(main), ...(accent ? { accent: shown(accent) } : {}) };
}

const MATERIALS: [Material, RegExp][] = [
  ["leather", /\b(?:leather|leatherette|faux leather|vegan leather|bonded leather)\b/i],
  ["fabric", /\b(?:fabric|upholster\w*|polyester|linen|velvet|boucl[eé]|chenille|cotton|wool|tweed|microfiber|shag|sherpa|performance weave)\b/i],
  ["stone", /\b(?:marble|stone|granite|travertine|quartz|terrazzo|concrete)\b/i],
  ["glass", /\b(?:tempered glass|glass top|glass)\b/i],
  ["wood", /\b(?:wood\w*|oak|walnut|pine|acacia|mango|ash|birch|veneer|mdf|rubberwood|mahogany|espresso)\b/i],
  ["metal", /\b(?:metal|steel|iron|aluminum|brass|chrome)\b/i],
];

/** The main material a page describes, or undefined. Soft furniture is judged by its covering, not its frame. */
export function materialFrom(name: string, text: string, soft: boolean): Material | undefined {
  const order = soft ? MATERIALS.slice(0, 2) : [...MATERIALS.slice(2), ...MATERIALS.slice(0, 2)];
  for (const source of [name, text]) {
    let best: { m: Material; n: number } | null = null;
    for (const [m, re] of order) {
      const n = source.match(new RegExp(re.source, "gi"))?.length ?? 0;
      if (n > (best?.n ?? 0)) best = { m, n };
    }
    if (best) return best.m;
  }
  return undefined;
}

/** Past this many stored designs, the ones nothing uses any more are removed. */
export const MANY_DESIGNS = 150;
/** The same for 3D models, which are much larger. */
export const MANY_MODELS = 30;

/** Designs that `layouts` never mentions. Those from the last day stay, since an undo or an open form may want them. */
export const unusedDesigns = (ids: string[], layouts: string, now: number): string[] =>
  ids.filter((id) => Number(id.split("-")[0]) < now - 86_400_000 && !layouts.includes(id));
