import { axis, wallCorners, wallSlab, inside, type Pt } from "./geometry.ts";
import { areas, biggestRect, type Mask } from "./readplan.ts";
import type { Layout } from "./schema.ts";

export type Space = { x: number; y: number; width: number; height: number };

/** Narrower or smaller clear areas are closets and leftovers, not rooms. */
const NARROW = 34;
const SMALL = 15 * 144;

/** Draws the walls on a grid, with doors and windows closed. */
function wallGrid(l: Pick<Layout, "walls" | "openings">) {
  if (l.walls.length < 3) return null;
  // Doors and windows count as closed, so whole walls are used.
  const slabs = l.walls.flatMap((w) => [wallSlab(w, -0.6, axis(w).length + 0.6), ...wallCorners({ ...l, walls: l.walls } as Layout, w)]);
  const all = slabs.flat();
  const [xs, ys] = [all.map((p) => p[0]), all.map((p) => p[1])];
  const x0 = Math.min(...xs);
  const y0 = Math.min(...ys);
  const span = Math.max(Math.max(...xs) - x0, Math.max(...ys) - y0);
  const cell = Math.max(1, span / 1200);
  const w = Math.ceil((Math.max(...xs) - x0) / cell) + 4;
  const h = Math.ceil((Math.max(...ys) - y0) / cell) + 4;
  const grid: Mask = { w, h, on: new Uint8Array(w * h) };
  const at = (c: number, o: number) => (c - 1.5) * cell + o; // the middle of a cell
  for (const s of slabs) {
    const [sx, sy] = [s.map((p) => p[0]), s.map((p) => p[1])];
    const range = (v: number[], o: number, max: number) => [Math.max(0, Math.floor((Math.min(...v) - o) / cell)), Math.min(max, Math.ceil((Math.max(...v) - o) / cell) + 4)];
    const [cx0, cx1] = range(sx, x0, w);
    const [cy0, cy1] = range(sy, y0, h);
    const box = s.every((p, k) => Math.abs(p[0] - s[(k + 1) % 4][0]) < 1e-6 || Math.abs(p[1] - s[(k + 1) % 4][1]) < 1e-6);
    const slack = cell * 0.55; // so walls that nearly touch leave no crack
    for (let y = cy0; y < cy1; y++) for (let x = cx0; x < cx1; x++) {
      const p: Pt = [at(x, x0), at(y, y0)];
      if (box ? p[0] > Math.min(...sx) - slack && p[0] < Math.max(...sx) + slack && p[1] > Math.min(...sy) - slack && p[1] < Math.max(...sy) + slack : inside(p, s)) grid.on[y * w + x] = 1;
    }
  }
  return { grid, cell, x0, y0, at, ...areas(grid, 0) };
}

/** Everything inside the outer walls, walls included, as a few rectangles. Empty if the walls don't close. */
export function footprint(l: Pick<Layout, "walls" | "openings">): Space[] {
  const g = wallGrid(l);
  if (!g || g.boxes.length < 2) return [];
  const { w, h } = g.grid;
  // One cell in from the outside, so the floor never pokes out past a wall.
  const outside = (x: number, y: number) => x < 0 || y < 0 || x >= w || y >= h || g.labels[y * w + x] === g.labels[0];
  const inner = (x: number, y: number) => !outside(x, y) && !outside(x - 1, y) && !outside(x + 1, y) && !outside(x, y - 1) && !outside(x, y + 1);
  const out: Space[] = [];
  let open: { x0: number; x1: number; y0: number }[] = [];
  for (let y = 0; y <= h; y++) {
    const runs: { x0: number; x1: number }[] = [];
    for (let x = 0; y < h && x < w; x++) {
      if (!inner(x, y)) continue;
      const x0 = x;
      while (inner(x, y)) x++;
      runs.push({ x0, x1: x });
    }
    const next: typeof open = [];
    for (const r of runs) next.push(open.find((o) => o.x0 === r.x0 && o.x1 === r.x1) ?? { ...r, y0: y });
    for (const o of open) if (!next.includes(o)) {
      out.push({ x: g.at(o.x0 - 0.5, g.x0), y: g.at(o.y0 - 0.5, g.y0), width: (o.x1 - o.x0) * g.cell, height: (y - o.y0) * g.cell });
    }
    open = next;
  }
  return out;
}

/**
 * The clear wall-to-wall rectangle in each room. Rooms joined by an open gap
 * are told apart by taking the largest rectangle, then the next largest.
 */
export function spaces(l: Pick<Layout, "walls" | "openings">): Space[] {
  const g = wallGrid(l);
  if (!g) return [];
  const { grid: { w }, cell, x0, y0, at, labels, boxes } = g;

  // Lines up a side with the wall face beside it, so the grid adds no rounding.
  const faces = { x: [] as [number, number, number][], y: [] as [number, number, number][] };
  for (const { from, to, thickness: t } of l.walls) {
    if (Math.abs(from[0] - to[0]) < 0.01) for (const s of [-t / 2, t / 2]) faces.x.push([from[0] + s, Math.min(from[1], to[1]), Math.max(from[1], to[1])]);
    if (Math.abs(from[1] - to[1]) < 0.01) for (const s of [-t / 2, t / 2]) faces.y.push([from[1] + s, Math.min(from[0], to[0]), Math.max(from[0], to[0])]);
  }
  const settle = (v: number, list: [number, number, number][], lo: number, hi: number) => {
    const close = list.filter(([f, a, b]) => Math.abs(f - v) <= cell * 1.6 && a < hi && b > lo).sort((a, b) => Math.abs(a[0] - v) - Math.abs(b[0] - v));
    return close[0]?.[0] ?? v;
  };

  const out: Space[] = [];
  boxes.forEach((b, n) => {
    if (n === labels[0] || b.size * cell * cell < SMALL) return;
    const part: Mask = { w: b.x1 - b.x0, h: b.y1 - b.y0, on: new Uint8Array((b.x1 - b.x0) * (b.y1 - b.y0)) };
    for (let y = 0; y < part.h; y++) for (let x = 0; x < part.w; x++) part.on[y * part.w + x] = labels[(y + b.y0) * w + x + b.x0] === n ? 1 : 0;
    for (let k = 0; k < 6; k++) {
      const r = biggestRect(part, 1);
      if (!r || (r.x1 - r.x0) * (r.y1 - r.y0) * cell * cell < SMALL) break;
      for (let y = r.y0; y < r.y1; y++) part.on.fill(0, y * part.w + r.x0, y * part.w + r.x1);
      const raw = { l: at(r.x0 + b.x0 - 0.5, x0), r: at(r.x1 + b.x0 - 0.5, x0), t: at(r.y0 + b.y0 - 0.5, y0), b: at(r.y1 + b.y0 - 0.5, y0) };
      const left = settle(raw.l, faces.x, raw.t, raw.b);
      const right = settle(raw.r, faces.x, raw.t, raw.b);
      const top = settle(raw.t, faces.y, raw.l, raw.r);
      const bottom = settle(raw.b, faces.y, raw.l, raw.r);
      if (Math.min(right - left, bottom - top) >= NARROW) out.push({ x: left, y: top, width: right - left, height: bottom - top });
    }
  });
  return out;
}

/** 148.2 becomes 12' 4". */
export function feetInches(n: number): string {
  const whole = Math.round(n);
  return `${Math.floor(whole / 12)}' ${whole % 12}"`;
}
