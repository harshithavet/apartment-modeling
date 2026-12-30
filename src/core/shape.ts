import type { Item, Shape } from "./schema.ts";

type Pt = [number, number];
export type Sized = Pick<Item, "width" | "depth"> & { shape?: Shape };
type Arm = { width: number; length?: number };

const box = (x0: number, y0: number, x1: number, y1: number): Pt[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const armLength = (a: Arm, depth: number) => a.length ?? depth;

/**
 * The convex pieces that make up an item, centered on 0, 0 with the front
 * facing down. Left and right are as seen by someone facing the front.
 */
export function localParts({ width, depth, shape }: Sized): Pt[][] {
  const w = width / 2;
  const d = depth / 2;
  if (shape?.kind === "sectional") {
    const out = [box(-w, -d, w, -d + shape.back)];
    if (shape.left) out.push(box(-w, -d, -w + shape.left.width, -d + armLength(shape.left, depth)));
    if (shape.right) out.push(box(w - shape.right.width, -d, w, -d + armLength(shape.right, depth)));
    return out;
  }
  if (shape?.kind === "corner" || shape?.kind === "round" || shape?.kind === "barrel") return [localOutline({ width, depth, shape })];
  return [box(-w, -d, w, d)];
}

/** The outer edge as a single polygon. */
export function localOutline({ width, depth, shape }: Sized): Pt[] {
  const w = width / 2;
  const d = depth / 2;
  if (shape?.kind === "sectional") {
    const { back, left, right } = shape;
    const front = -d + back;
    const out: Pt[] = [[-w, -d], [w, -d]];
    if (right) out.push([w, -d + armLength(right, depth)], [w - right.width, -d + armLength(right, depth)], [w - right.width, front]);
    else out.push([w, front]);
    if (left) out.push([-w + left.width, front], [-w + left.width, -d + armLength(left, depth)], [-w, -d + armLength(left, depth)]);
    else out.push([-w, front]);
    return out;
  }
  if (shape?.kind === "corner") {
    const s = shape.side;
    return s > 0 ? [[-w, -d], [w, -d], [w, -d + s], [-w + s, d], [-w, d]] : [[-w, -d], [w, -d], [-w, d]];
  }
  if (shape?.kind === "round") {
    return Array.from({ length: 48 }, (_, k): Pt => [w * Math.cos((k * Math.PI) / 24), d * Math.sin((k * Math.PI) / 24)]);
  }
  if (shape?.kind === "barrel") {
    const deep = Math.min(depth * 0.8, w);
    const arc = Array.from({ length: 33 }, (_, k): Pt => [-w * Math.cos((k * Math.PI) / 32), -d + deep - deep * Math.sin((k * Math.PI) / 32)]);
    return [...arc, [w, d], [-w, d]];
  }
  return box(-w, -d, w, d);
}

/** The front edge, and the clearest spot for a label. */
export function localMarks({ width, depth, shape }: Sized): { front: [Pt, Pt] | null; label: { x: number; y: number; width: number; depth: number } } {
  const w = width / 2;
  const d = depth / 2;
  if (shape?.kind === "sectional") {
    const y = -d + shape.back;
    const from = -w + (shape.left?.width ?? 0);
    const to = w - (shape.right?.width ?? 0);
    const trim = (to - from) * 0.1;
    return { front: [[from + trim, y - 2], [to - trim, y - 2]], label: { x: 0, y: -d + shape.back / 2, width, depth: shape.back } };
  }
  if (shape?.kind === "corner") {
    const s = shape.side;
    const [a, b]: Pt[] = [[w - 2, -d + s - 1], [-w + s - 1, d - 2]];
    const mid = (t: number): Pt => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    return { front: [mid(0.15), mid(0.85)], label: { x: -w * 0.25, y: -d * 0.3, width: width * 0.6, depth: depth * 0.4 } };
  }
  const label = { x: 0, y: 0, width, depth };
  if (shape?.kind === "round") return { front: null, label: { ...label, width: width * 0.85, depth: depth * 0.6 } };
  const inset = Math.min(2, depth / 6);
  return { front: [[-width * 0.35, d - inset], [width * 0.35, d - inset]], label };
}

/** Says why a shape can't exist at an item's overall size, or returns null. */
export function shapeProblem({ width, depth, shape }: Sized): string | null {
  if (shape?.kind === "sectional") {
    const arms = [shape.left, shape.right].filter((a) => a !== undefined);
    if (!arms.length) return "needs a side part";
    if (shape.back >= depth) return "needs a main part shallower than the overall depth";
    if (arms.reduce((n, a) => n + a.width, 0) >= width) return "has side parts wider than the whole piece";
    if (arms.some((a) => armLength(a, depth) > depth + 0.01)) return "has a side part longer than the overall depth";
    if (arms.some((a) => armLength(a, depth) <= shape.back)) return "needs side parts longer than the main part is deep";
  }
  if (shape?.kind === "corner" && shape.side >= Math.min(width, depth)) return "has straight ends deeper than the whole piece";
  return null;
}

const tidy = (n: number) => Math.round(n * 4) / 4;

/** A typical shape at a given size, to start from when the inner sizes aren't known. */
export function typicalShape(kind: "rect" | "l" | "u" | "corner" | "round" | "barrel", width: number, depth: number, desk = false): Shape {
  if (kind === "rect" || kind === "round" || kind === "barrel") return { kind };
  if (kind === "corner") return { kind, side: tidy(Math.min(width, depth) * 0.4) };
  const back = tidy(Math.min(desk ? 24 : 38, depth * 0.6));
  const arm = { width: tidy(Math.min(desk ? 24 : 36, width * 0.4)) };
  return kind === "l" ? { kind: "sectional", back, right: arm } : { kind: "sectional", back, left: arm, right: { ...arm } };
}

export function flip(shape: Shape): Shape {
  if (shape.kind !== "sectional") return shape;
  const { left, right, ...rest } = shape;
  return { ...rest, ...(right ? { left: right } : {}), ...(left ? { right: left } : {}) };
}

/** Compares plain values, looking inside objects. */
export function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}
