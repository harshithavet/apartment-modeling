import type { Item, Layout, Opening, Wall } from "./schema.ts";

export type Pt = [number, number];
export type Warning = { kind: "overlap" | "wall" | "door" | "outside"; ids: string[]; message: string };

/** Contact shallower than this is touching, not overlapping. */
const EPS = 0.01;

export function corners(i: Pick<Item, "x" | "y" | "width" | "depth" | "rotation">): Pt[] {
  const a = (i.rotation * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const w = i.width / 2;
  const d = i.depth / 2;
  return ([[-w, -d], [w, -d], [w, d], [-w, d]] as Pt[]).map(([x, y]) => [i.x + x * c - y * s, i.y + x * s + y * c]);
}

export function bounds(i: Parameters<typeof corners>[0]) {
  const p = corners(i);
  const xs = p.map((q) => q[0]);
  const ys = p.map((q) => q[1]);
  return { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) };
}

/** Separating axis test for convex polygons. */
export function overlaps(a: Pt[], b: Pt[]): boolean {
  for (const poly of [a, b]) {
    for (let i = 0; i < poly.length; i++) {
      const [x1, y1] = poly[i];
      const [x2, y2] = poly[(i + 1) % poly.length];
      const len = Math.hypot(x2 - x1, y2 - y1);
      if (len < 1e-9) continue;
      const nx = (y1 - y2) / len;
      const ny = (x2 - x1) / len;
      const pa = a.map(([x, y]) => x * nx + y * ny);
      const pb = b.map(([x, y]) => x * nx + y * ny);
      if (Math.min(Math.max(...pa), Math.max(...pb)) - Math.max(Math.min(...pa), Math.min(...pb)) <= EPS) return false;
    }
  }
  return true;
}

export function inside([x, y]: Pt, poly: Pt[]): boolean {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

export const roomOf = (l: Layout, i: Item) => l.rooms.find((r) => inside([i.x, i.y], r.points));

function axis(w: Wall) {
  const length = Math.hypot(w.to[0] - w.from[0], w.to[1] - w.from[1]);
  const dx = (w.to[0] - w.from[0]) / length;
  const dy = (w.to[1] - w.from[1]) / length;
  const at = (along: number, side = 0): Pt => [w.from[0] + dx * along - dy * side, w.from[1] + dy * along + dx * side];
  return { length, at };
}

/** Part of a wall between two distances from its start. */
export function wallSlab(w: Wall, start: number, end: number): Pt[] {
  const { at } = axis(w);
  const t = w.thickness / 2;
  return [at(start, -t), at(end, -t), at(end, t), at(start, t)];
}

/** Solid wall pieces, leaving gaps at doors and openings. Windows stay solid. */
export function wallPieces(l: Layout, w: Wall): Pt[][] {
  const gaps = l.openings.filter((o) => o.wallId === w.id && o.type !== "window").sort((a, b) => a.offset - b.offset);
  const out: Pt[][] = [];
  let from = 0;
  for (const g of gaps) {
    if (g.offset > from) out.push(wallSlab(w, from, g.offset));
    from = Math.max(from, g.offset + g.width);
  }
  const { length } = axis(w);
  if (length > from) out.push(wallSlab(w, from, length));
  return out;
}

/** Area swept by a door: hinge point first, then the arc from closed to open. */
export function doorSwing(o: Opening, w: Wall): Pt[] {
  const { at } = axis(w);
  const hinge = o.hinge === "end" ? o.offset + o.width : o.offset;
  const along = o.hinge === "end" ? -1 : 1;
  const side = o.swing === "left" ? -1 : 1;
  const arc = Array.from({ length: 13 }, (_, k): Pt => {
    const a = (k / 12) * (Math.PI / 2);
    return at(hinge + along * o.width * Math.cos(a), side * o.width * Math.sin(a));
  });
  return [at(hinge), ...arc];
}

export function warnings(l: Layout): Warning[] {
  const out: Warning[] = [];
  const solid = [...l.furniture, ...l.fixtures].filter((i) => i.layer === "standing");
  const walls = l.walls.flatMap((w) => wallPieces(l, w));
  const doors = l.openings.flatMap((o) => {
    const w = l.walls.find((w) => w.id === o.wallId);
    return o.type === "door" && w ? [{ id: o.id, area: doorSwing(o, w) }] : [];
  });
  l.furniture.forEach((i) => {
    const shape = corners(i);
    if (i.layer === "standing") {
      for (const other of solid.slice(solid.indexOf(i) + 1)) {
        if (overlaps(shape, corners(other))) {
          out.push({ kind: "overlap", ids: [i.id, other.id], message: `${i.label} overlaps ${other.label}` });
        }
      }
      for (const d of doors) {
        if (overlaps(shape, d.area)) out.push({ kind: "door", ids: [i.id, d.id], message: `${i.label} blocks ${d.id}` });
      }
    }
    if (walls.some((p) => overlaps(shape, p))) {
      out.push({ kind: "wall", ids: [i.id], message: `${i.label} runs into a wall` });
    }
    if (l.rooms.length && !roomOf(l, i)) {
      out.push({ kind: "outside", ids: [i.id], message: `${i.label} is outside every room` });
    }
  });
  return out;
}
