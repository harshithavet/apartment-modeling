import type { Item, Layout, Opening, Wall } from "./schema.ts";
import { localOutline, localParts } from "./shape.ts";

export type Pt = [number, number];
export type Warning = { kind: "overlap" | "wall" | "door" | "outside"; ids: string[]; message: string };

/** Contact shallower than this is touching, not overlapping. */
const EPS = 0.01;

type Placed = Pick<Item, "x" | "y" | "width" | "depth" | "rotation" | "shape">;

/** Turns points measured from an item's center into plan points. */
export function place(i: Pick<Item, "x" | "y" | "rotation">, points: Pt[]): Pt[] {
  const a = (i.rotation * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  return points.map(([x, y]) => [i.x + x * c - y * s, i.y + x * s + y * c]);
}

export const outline = (i: Placed): Pt[] => place(i, localOutline(i));
/** The convex pieces of an item. They may overlap one another. */
export const parts = (i: Placed): Pt[][] => localParts(i).map((p) => place(i, p));
/** Whether any piece of one overlaps any piece of the other. */
export const collide = (a: Pt[][], b: Pt[][]) => a.some((p) => b.some((q) => overlaps(p, q)));

export function boxOf(p: Pt[]) {
  const xs = p.map((q) => q[0]);
  const ys = p.map((q) => q[1]);
  return { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) };
}
export const bounds = (i: Placed) => boxOf(outline(i));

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

/** Measures along a wall from its start, and sideways from its centerline. */
export function axis(w: Pick<Wall, "from" | "to">) {
  const length = Math.hypot(w.to[0] - w.from[0], w.to[1] - w.from[1]);
  const dx = (w.to[0] - w.from[0]) / length;
  const dy = (w.to[1] - w.from[1]) / length;
  const at = (along: number, side = 0): Pt => [w.from[0] + dx * along - dy * side, w.from[1] + dy * along + dx * side];
  const project = ([x, y]: Pt) => ({ along: (x - w.from[0]) * dx + (y - w.from[1]) * dy, side: (y - w.from[1]) * dx - (x - w.from[0]) * dy });
  return { length, at, project };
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

/** Whether a door turns on hinges. Sliding, folding and barn doors need no room to swing. */
export const swings = (o: Opening): boolean => o.type === "door" && (o.style ?? "swing") === "swing";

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

/** Squares off the corners where walls meet, which plain slabs would leave notched. */
export function wallCorners(l: Layout, w: Wall): Pt[][] {
  const { length } = axis(w);
  const t = w.thickness / 2;
  const met = (p: Pt) => l.walls.some((o) => o !== w && [o.from, o.to].some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < 0.1));
  return [...(met(w.from) ? [wallSlab(w, -t, 0)] : []), ...(met(w.to) ? [wallSlab(w, length, length + t)] : [])];
}

/** The wall, door or window at a point, allowing `reach` inches of slack. */
export function structureAt(l: Layout, p: Pt, reach: number): { wall: Wall; along: number; opening?: Opening } | null {
  let best: { wall: Wall; along: number; gap: number } | null = null;
  for (const wall of l.walls) {
    const { length, project } = axis(wall);
    const { along, side } = project(p);
    const gap = Math.hypot(Math.max(0, Math.abs(side) - wall.thickness / 2), Math.max(0, -along, along - length));
    if (gap <= reach && (!best || gap < best.gap)) best = { wall, along: Math.min(length, Math.max(0, along)), gap };
  }
  if (!best) return null;
  const { wall, along } = best;
  const opening = l.openings.find((o) => o.wallId === wall.id && along >= o.offset && along <= o.offset + o.width);
  return { wall, along, opening };
}

export function warnings(l: Layout): Warning[] {
  const out: Warning[] = [];
  const solid = [...l.furniture, ...l.fixtures].filter((i) => i.layer === "standing" && !i.lift);
  const walls = l.walls.flatMap((w) => wallPieces(l, w));
  const doors = l.openings.flatMap((o) => {
    const w = l.walls.find((w) => w.id === o.wallId);
    return swings(o) && w ? [{ id: o.id, area: doorSwing(o, w) }] : [];
  });
  l.furniture.forEach((i) => {
    const shape = parts(i);
    if (i.layer === "standing") {
      for (const other of solid.slice(solid.indexOf(i) + 1)) {
        if (collide(shape, parts(other))) {
          out.push({ kind: "overlap", ids: [i.id, other.id], message: `${i.label} overlaps ${other.label}` });
        }
      }
      for (const d of doors) {
        if (collide(shape, [d.area])) out.push({ kind: "door", ids: [i.id, d.id], message: `${i.label} blocks ${d.id}` });
      }
    }
    if (walls.some((p) => collide(shape, [p]))) {
      out.push({ kind: "wall", ids: [i.id], message: `${i.label} runs into a wall` });
    }
    if (l.rooms.length && !roomOf(l, i)) {
      out.push({ kind: "outside", ids: [i.id], message: `${i.label} is outside every room` });
    }
  });
  return out;
}
