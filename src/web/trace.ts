import type { Pt } from "../core/geometry.ts";
import type { Layout } from "../core/schema.ts";
import { round } from "./drag.ts";

/**
 * Where a wall corner lands: on a nearby existing corner, otherwise straight
 * from `start` when nearly level or upright, lined up with other corners.
 */
export function snapCorner(l: Layout, p: Pt, start: Pt | null, reach: number, free: boolean): Pt {
  const corners = l.walls.flatMap((w) => [w.from, w.to] as Pt[]).concat(start ? [start] : []);
  let near: Pt | null = null;
  for (const c of corners) {
    const d = Math.hypot(c[0] - p[0], c[1] - p[1]);
    if (d <= reach && (!near || d < Math.hypot(near[0] - p[0], near[1] - p[1]))) near = c;
  }
  if (near) return near;
  if (free) return [round(p[0]), round(p[1])];

  const line = (v: number, k: 0 | 1) => {
    const close = corners.map((c) => c[k]).filter((c) => Math.abs(c - v) <= reach);
    return close.length ? close.reduce((a, b) => (Math.abs(b - v) < Math.abs(a - v) ? b : a)) : null;
  };
  const step = (v: number, k: 0 | 1) => line(v, k) ?? (start ? round(start[k] + Math.round(v - start[k])) : Math.round(v));
  if (start) {
    const dx = Math.abs(p[0] - start[0]);
    const dy = Math.abs(p[1] - start[1]);
    const slope = Math.tan((6 * Math.PI) / 180);
    if (dy <= dx * slope) return [step(p[0], 0), start[1]];
    if (dx <= dy * slope) return [start[0], step(p[1], 1)];
  }
  return [step(p[0], 0), step(p[1], 1)];
}
