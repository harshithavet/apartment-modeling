import { bounds } from "../core/geometry.ts";
import type { Item, Layout } from "../core/schema.ts";

export const round = (n: number) => Math.round(n * 100) / 100;

/**
 * Snaps an item's edges to room walls and other furniture within `reach` inches,
 * otherwise puts its left and top edges on whole inches.
 */
export function snap(l: Layout, item: Item, reach: number): { x: number; y: number } {
  const b = bounds(item);
  const near = (lo: number, hi: number, lines: number[]) => {
    let best: number | null = null;
    for (const line of lines) {
      for (const d of [line - lo, line - hi]) {
        if (Math.abs(d) <= reach && (best === null || Math.abs(d) < Math.abs(best))) best = d;
      }
    }
    return best ?? Math.round(lo) - lo;
  };
  const xs: number[] = [];
  const ys: number[] = [];
  for (const r of l.rooms) {
    r.points.forEach(([x, y], k) => {
      const [x2, y2] = r.points[(k + 1) % r.points.length];
      if (x === x2 && Math.min(y, y2) < b.bottom && Math.max(y, y2) > b.top) xs.push(x);
      if (y === y2 && Math.min(x, x2) < b.right && Math.max(x, x2) > b.left) ys.push(y);
    });
  }
  for (const o of [...l.furniture, ...l.fixtures]) {
    if (o.id === item.id || o.layer === "floor") continue;
    const c = bounds(o);
    // Only line up with pieces that are close by.
    if (c.left - 24 > b.right || c.right + 24 < b.left || c.top - 24 > b.bottom || c.bottom + 24 < b.top) continue;
    xs.push(c.left, c.right);
    ys.push(c.top, c.bottom);
  }
  return { x: round(item.x + near(b.left, b.right, xs)), y: round(item.y + near(b.top, b.bottom, ys)) };
}
