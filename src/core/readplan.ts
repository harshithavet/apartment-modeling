/**
 * Finds the walls, doors and windows in a picture of a floor plan. It expects
 * what listings usually show: solid dark walls that run level and upright.
 * Everything here is in picture pixels.
 */
export type Picture = { width: number; height: number; /** 0 is black, 255 is white. */ lum: Uint8Array };
export type Box = { x0: number; y0: number; x1: number; y1: number }; // x1 and y1 are just past the edge
export type Mask = { w: number; h: number; on: Uint8Array };

export type FoundOpening = { type: "door" | "window"; offset: number; width: number; hinge?: "start" | "end"; swing?: "left" | "right" };
export type FoundWall = { from: [number, number]; to: [number, number]; thickness: number; openings: FoundOpening[] };
export type PlanReading = {
  walls: FoundWall[];
  box: Box;
  /** Everything inside the outer walls, walls included. Null if the outline has a hole. */
  area: number | null;
  /** The biggest clear rectangle in each room. */
  rooms: { w: number; h: number }[];
};

const boxW = (b: Box) => b.x1 - b.x0;
const boxH = (b: Box) => b.y1 - b.y0;

/** Counts set pixels in any rectangle in constant time. */
function counter({ w, h, on }: Mask) {
  const sums = new Uint32Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += on[y * w + x];
      sums[(y + 1) * (w + 1) + x + 1] = sums[y * (w + 1) + x + 1] + row;
    }
  }
  const cx = (x: number) => Math.min(w, Math.max(0, x));
  const cy = (y: number) => Math.min(h, Math.max(0, y));
  return (x0: number, y0: number, x1: number, y1: number) => {
    const [a, b, c, d] = [cx(x0), cy(y0), cx(x1), cy(y1)];
    return c <= a || d <= b ? 0 : sums[d * (w + 1) + c] - sums[b * (w + 1) + c] - sums[d * (w + 1) + a] + sums[b * (w + 1) + a];
  };
}

/** Removes anything thinner than `k`, such as text, fixtures and dimension lines. */
function keepThick(m: Mask, k: number): Mask {
  const count = counter(m);
  const core: Mask = { w: m.w, h: m.h, on: new Uint8Array(m.w * m.h) };
  for (let y = 0; y + k <= m.h; y++) for (let x = 0; x + k <= m.w; x++) if (count(x, y, x + k, y + k) === k * k) core.on[y * m.w + x] = 1;
  const near = counter(core);
  const on = new Uint8Array(m.w * m.h);
  for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) if (near(x - k + 1, y - k + 1, x + 1, y + 1)) on[y * m.w + x] = 1;
  return { w: m.w, h: m.h, on };
}

/** Connected areas of pixels with the given value. */
export function areas({ w, h, on }: Mask, value: 0 | 1): { labels: Int32Array; boxes: (Box & { size: number })[] } {
  const labels = new Int32Array(w * h).fill(-1);
  const boxes: (Box & { size: number })[] = [];
  const stack: number[] = [];
  for (let s = 0; s < on.length; s++) {
    if (on[s] !== value || labels[s] >= 0) continue;
    const n = boxes.length;
    const b = { x0: w, y0: h, x1: 0, y1: 0, size: 0 };
    labels[s] = n;
    stack.push(s);
    while (stack.length) {
      const i = stack.pop()!;
      const x = i % w;
      const y = (i - x) / w;
      b.size++;
      b.x0 = Math.min(b.x0, x); b.x1 = Math.max(b.x1, x + 1);
      b.y0 = Math.min(b.y0, y); b.y1 = Math.max(b.y1, y + 1);
      const visit = (j: number) => { if (on[j] === value && labels[j] < 0) { labels[j] = n; stack.push(j); } };
      if (x > 0) visit(i - 1);
      if (x < w - 1) visit(i + 1);
      if (y > 0) visit(i - w);
      if (y < h - 1) visit(i + w);
    }
    boxes.push(b);
  }
  return { labels, boxes };
}

/** The usual wall thickness: the one that accounts for the most ink. */
function mainThickness({ w, h, on }: Mask): number {
  const across = new Uint16Array(w * h);
  const down = new Uint16Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0, s = 0; x <= w; x++) {
    if (x < w && on[y * w + x]) continue;
    across.fill(x - s, y * w + s, y * w + x);
    s = x + 1;
  }
  for (let x = 0; x < w; x++) for (let y = 0, s = 0; y <= h; y++) {
    if (y < h && on[y * w + x]) continue;
    for (let q = s; q < y; q++) down[q * w + x] = y - s;
    s = y + 1;
  }
  const ink = new Float64Array(64);
  for (let i = 0; i < on.length; i++) if (on[i]) ink[Math.min(63, across[i], down[i])]++;
  let best = 0;
  for (let t = 4; t < 60; t++) if (ink[t - 1] + ink[t] + ink[t + 1] > (best ? ink[best - 1] + ink[best] + ink[best + 1] : 0)) best = t;
  return best;
}

export function biggestRect({ w, h, on }: Mask, value: 0 | 1): Box | null {
  const heights = new Int32Array(w + 1);
  const stack = new Int32Array(w + 2);
  let best: Box | null = null;
  let most = 0;
  for (let y = 0; y < h; y++) {
    let top = 0;
    for (let x = 0; x <= w; x++) {
      heights[x] = x < w && on[y * w + x] === value ? heights[x] + 1 : 0;
      while (top && heights[stack[top - 1]] >= heights[x]) {
        const tall = heights[stack[--top]];
        const left = top ? stack[top - 1] + 1 : 0;
        if (tall * (x - left) > most) {
          most = tall * (x - left);
          best = { x0: left, y0: y - tall + 1, x1: x, y1: y + 1 };
        }
      }
      stack[top++] = x;
    }
  }
  return best;
}

const paint = (m: Mask, b: Box, value: 0 | 1) => {
  for (let y = Math.max(0, b.y0); y < Math.min(m.h, b.y1); y++) m.on.fill(value, y * m.w + Math.max(0, b.x0), y * m.w + Math.min(m.w, b.x1));
};

type Gap = Box & { flat: boolean; length: number; owner: number; found?: FoundOpening; windowish: boolean };

/** Looks for the quarter circle a door is drawn with, from either end of the gap and to either side. */
function doorIn(g: Gap, ink: (x: number, y: number) => boolean): FoundOpening | undefined {
  const a0 = g.flat ? g.x0 : g.y0;
  const a1 = g.flat ? g.x1 : g.y1;
  const c0 = g.flat ? g.y0 : g.x0;
  const c1 = g.flat ? g.y1 : g.x1;
  const len = a1 - a0;
  let best = 0.72;
  let found: FoundOpening | undefined;
  for (const hinge of ["start", "end"] as const) for (const side of [-1, 1]) {
    for (const across of [c0, (c0 + c1) / 2, c1]) for (const inset of [0, 0.05, 0.1, 0.15, 0.2]) {
      const origin = hinge === "start" ? a0 + inset * len : a1 - inset * len;
      const dir = hinge === "start" ? 1 : -1;
      for (let ra = 0.72; ra <= 1.08; ra += 0.04) for (let rc = 0.72; rc <= 1.12; rc += 0.04) {
        let hits = 0;
        for (let k = 0; k < 24; k++) {
          const t = ((12 + (66 * k) / 23) * Math.PI) / 180;
          const along = origin + dir * Math.cos(t) * ra * len;
          const off = across + side * Math.sin(t) * rc * len;
          if (g.flat ? ink(along, off) : ink(off, along)) hits++;
        }
        if (hits / 24 > best) {
          best = hits / 24;
          // Walls run right or down, so "right" is below a level wall and left of an upright one.
          found = { type: "door", offset: 0, width: len, hinge, swing: (side === 1) === g.flat ? "right" : "left" };
        }
      }
    }
  }
  return found;
}

function read(pic: Picture, cutoff: number): PlanReading | null {
  const { width: W, height: H, lum } = pic;
  const dark: Mask = { w: W, h: H, on: Uint8Array.from(lum, (v) => (v < cutoff ? 1 : 0)) };
  const usual = mainThickness(dark);
  if (!usual) return null;
  const least = Math.max(3, Math.round(usual * 0.36));
  const thick = keepThick(dark, least);

  // The plan is the widest-reaching connected piece, plus whatever sits in or right beside it.
  const { labels, boxes } = areas(thick, 1);
  if (!boxes.length) return null;
  const reach = (b: Box) => boxW(b) * boxH(b);
  const main = boxes.reduce((a, b) => (reach(b) > reach(a) ? b : a));
  const box: Box = { x0: main.x0, y0: main.y0, x1: main.x1, y1: main.y1 };
  const kept = new Set([boxes.indexOf(main)]);
  // Loose specks this small are lettering, not walls.
  const speck = Math.max(usual * 1.2, 0.045 * Math.max(boxW(main), boxH(main)));
  for (let grew = true; grew; ) {
    grew = false;
    const m = 0.06 * Math.max(boxW(box), boxH(box));
    boxes.forEach((b, i) => {
      if (kept.has(i) || Math.max(boxW(b), boxH(b)) < speck) return;
      if (b.x0 > box.x1 + m || b.x1 < box.x0 - m || b.y0 > box.y1 + m || b.y1 < box.y0 - m) return;
      kept.add(i);
      box.x0 = Math.min(box.x0, b.x0); box.y0 = Math.min(box.y0, b.y0);
      box.x1 = Math.max(box.x1, b.x1); box.y1 = Math.max(box.y1, b.y1);
      grew = true;
    });
  }
  const span = Math.max(boxW(box), boxH(box));
  if (span < 80 || Math.min(boxW(box), boxH(box)) < 40) return null;

  // Work on just the plan, with a margin so the outside is one connected area.
  const pad = 2;
  const ox = box.x0 - pad;
  const oy = box.y0 - pad;
  const solid: Mask = { w: boxW(box) + pad * 2, h: boxH(box) + pad * 2, on: new Uint8Array((boxW(box) + pad * 2) * (boxH(box) + pad * 2)) };
  for (let y = box.y0; y < box.y1; y++) for (let x = box.x0; x < box.x1; x++) {
    const l = labels[y * W + x];
    if (l >= 0 && kept.has(l)) solid.on[(y - oy) * solid.w + x - ox] = 1;
  }

  // Peel off the largest rectangle until only crumbs are left.
  const rest: Mask = { ...solid, on: solid.on.slice() };
  const bars: Box[] = [];
  for (let n = 0; n < 500; n++) {
    const r = biggestRect(rest, 1);
    if (!r || boxW(r) * boxH(r) < least * least * 1.1) break;
    paint(rest, r, 0);
    if (Math.min(boxW(r), boxH(r)) >= Math.max(3, least * 0.8)) bars.push(r);
  }
  if (bars.length < 4) return null;

  // Follow each wall past its end to the next one. What lies between may be a door or window.
  const inkAt = (x: number, y: number, faint = 205) => {
    const px = Math.round(x) + ox;
    const py = Math.round(y) + oy;
    return px >= 0 && py >= 0 && px < W && py < H && lum[py * W + px] < faint && !(solid.on[Math.round(y) * solid.w + Math.round(x)] && x >= 0 && y >= 0 && x < solid.w && y < solid.h);
  };
  // Door arcs are often the faintest lines on the plan.
  const near = (x: number, y: number) => inkAt(x, y, 228) || inkAt(x + 1, y, 228) || inkAt(x - 1, y, 228) || inkAt(x, y + 1, 228) || inkAt(x, y - 1, 228);
  const filled = counter(solid);
  const gaps: Gap[] = [];
  const longest = 0.24 * span;
  bars.forEach((r, owner) => {
    const ratio = boxW(r) / boxH(r);
    for (const flat of [true, false]) {
      if (flat ? ratio < 0.67 : ratio > 1.5) continue;
      for (const dir of [-1, 1]) {
        const [c0, c1] = flat ? [r.y0, r.y1] : [r.x0, r.x1];
        const trim = Math.floor((c1 - c0) / 4);
        const limit = flat ? solid.w : solid.h;
        const blocked = (p: number) =>
          (flat ? filled(p, c0 + trim, p + 1, c1 - trim) : filled(c0 + trim, p, c1 - trim, p + 1)) * 2 >= c1 - c0 - trim * 2;
        let start = dir > 0 ? (flat ? r.x1 : r.y1) : (flat ? r.x0 : r.y0) - 1;
        // The blurred end of this same wall is not the next wall.
        for (let n = 0; n < usual * 0.4 && blocked(start); n++) start += dir;
        for (let p = start, d = 0; p >= 0 && p < limit && d <= longest; p += dir, d++) {
          if (!blocked(p)) continue;
          if (d >= usual * 1.3 && c1 - c0 <= usual * 2.5) {
            const [a0, a1] = dir > 0 ? [start, p] : [p + 1, start + 1];
            // A strip running right beside a wall is that wall's edge, not an opening.
            const beside = Math.max(
              flat ? filled(a0, c0 - 3, a1, c0) : filled(c0 - 3, a0, c0, a1),
              flat ? filled(a0, c1, a1, c1 + 3) : filled(c1, a0, c1 + 3, a1),
            );
            if (beside > (a1 - a0) * 3 * 0.5) break;
            gaps.push({ ...(flat ? { x0: a0, x1: a1, y0: c0, y1: c1 } : { x0: c0, x1: c1, y0: a0, y1: a1 }), flat, length: a1 - a0, owner, windowish: false });
          }
          break;
        }
      }
    }
  });

  for (const g of gaps) {
    g.found = doorIn(g, near);
    if (g.found) continue;
    // Windows and glass doors are drawn as lines running the length of the gap.
    let lined = 0;
    for (let a = 0; a < g.length; a++) {
      for (let c = 0; c < (g.flat ? boxH(g) : boxW(g)); c++) {
        if (g.flat ? inkAt(g.x0 + a, g.y0 + c) : inkAt(g.x0 + c, g.y0 + a)) { lined++; break; }
      }
    }
    g.windowish = lined / g.length > 0.92;
  }

  // Something much wider than the other doors is a pair of closet doors. Leave a plain gap there.
  const widths = gaps.filter((g) => g.found).map((g) => g.length).sort((a, b) => a - b);
  const typical = widths[Math.floor(widths.length / 2)];
  if (widths.length > 2) for (const g of gaps) if (g.length > typical * 1.5) g.found = undefined;

  // Both walls beside a gap report it, so keep one: the clearest, on the longest wall.
  const size = (i: number) => Math.max(boxW(bars[i]), boxH(bars[i]));
  const lengthways = (g: Gap) => (g.flat ? boxW(bars[g.owner]) >= boxH(bars[g.owner]) : boxH(bars[g.owner]) > boxW(bars[g.owner]));
  const rank = (g: Gap) => (g.found ? 4 : g.windowish ? 2 : 0) + (lengthways(g) ? 1 : 0) + size(g.owner) / 1e5;
  const unique: Gap[] = [];
  for (const g of [...gaps].sort((a, b) => rank(b) - rank(a))) {
    const clash = unique.some((u) => {
      const x = Math.min(u.x1, g.x1) - Math.max(u.x0, g.x0);
      const y = Math.min(u.y1, g.y1) - Math.max(u.y0, g.y0);
      return x > 0 && y > 0 && (u.flat === g.flat || u.found || u.windowish);
    });
    if (!clash) unique.push(g);
  }

  // Close the openings and see what the walls enclose, plugging plain gaps only if it still leaks.
  const closed: Mask = { ...solid, on: solid.on.slice() };
  for (const g of unique) if (g.found || g.windowish) paint(closed, g, 1);
  const plain = unique.filter((g) => !g.found && !g.windowish).sort((a, b) => a.length - b.length);
  const outsideOf = () => {
    const a = areas(closed, 0);
    return { ...a, outer: a.labels[0], inner: closed.w * closed.h - a.boxes[a.labels[0]].size };
  };
  let view = outsideOf();
  const enough = 0.5 * boxW(box) * boxH(box);
  for (const g of plain) {
    if (view.inner >= enough) break;
    paint(closed, g, 1);
    view = outsideOf();
  }
  const enclosed = view.inner >= enough;

  // A real window has the outside on one side of it. Indoors, a line across a gap is only trim.
  const isOutside = (x: number, y: number) => x < 0 || y < 0 || x >= closed.w || y >= closed.h || view.labels[y * closed.w + x] === view.outer;
  const openings = unique.filter((g) => {
    if (g.found) return true;
    if (!g.windowish) return false;
    if (!enclosed) return true;
    const mx = Math.round((g.x0 + g.x1) / 2);
    const my = Math.round((g.y0 + g.y1) / 2);
    const far = Math.round(usual * 0.6) + 1;
    return g.flat ? isOutside(mx, g.y0 - far) !== isOutside(mx, g.y1 + far) : isOutside(g.x0 - far, my) !== isOutside(g.x1 + far, my);
  });

  // Rooms, for matching against printed sizes.
  for (const g of plain) if (g.length < 0.13 * span) paint(closed, g, 1);
  const spaces = areas(closed, 0);
  const rooms = spaces.boxes.flatMap((b, i) => {
    if (i === spaces.labels[0] || b.size < 0.01 * reach(box)) return [];
    const part: Mask = { w: boxW(b), h: boxH(b), on: new Uint8Array(boxW(b) * boxH(b)) };
    for (let y = 0; y < part.h; y++) for (let x = 0; x < part.w; x++) part.on[y * part.w + x] = spaces.labels[(y + b.y0) * closed.w + x + b.x0] === i ? 1 : 0;
    const r = biggestRect(part, 1);
    return r ? [{ w: boxW(r), h: boxH(r) }] : [];
  });

  // Each wall grows over the openings beside it, so they can be moved and resized along it.
  const spans = bars.map((r) => ({ ...r, flat: boxW(r) >= boxH(r), gaps: [] as Gap[] }));
  for (const g of openings) {
    let s = spans[g.owner];
    if (s.flat !== g.flat) spans.push((s = { x0: g.x0, y0: g.y0, x1: g.x1, y1: g.y1, flat: g.flat, gaps: [] }));
    s.x0 = Math.min(s.x0, g.flat ? g.x0 : s.x0); s.x1 = Math.max(s.x1, g.flat ? g.x1 : s.x1);
    s.y0 = Math.min(s.y0, g.flat ? s.y0 : g.y0); s.y1 = Math.max(s.y1, g.flat ? s.y1 : g.y1);
    s.gaps.push(g);
  }
  const walls = spans.map((s): FoundWall => {
    const cx = (s.x0 + s.x1) / 2 + ox;
    const cy = (s.y0 + s.y1) / 2 + oy;
    return {
      from: s.flat ? [s.x0 + ox, cy] : [cx, s.y0 + oy],
      to: s.flat ? [s.x1 + ox, cy] : [cx, s.y1 + oy],
      thickness: s.flat ? boxH(s) : boxW(s),
      openings: s.gaps.map((g) => ({ ...(g.found ?? { type: "window" as const, offset: 0, width: 0 }), offset: s.flat ? g.x0 - s.x0 : g.y0 - s.y0, width: g.length })),
    };
  });
  return { walls, box, area: enclosed ? view.inner : null, rooms };
}

/** Reads the plan, trying again for gray walls if black ones don't add up to a closed outline. */
export function readPlan(pic: Picture): PlanReading | null {
  let best: PlanReading | null = null;
  for (const cutoff of [100, 170]) {
    const r = read(pic, cutoff);
    if (r?.area) return r;
    best ??= r;
  }
  return best;
}
