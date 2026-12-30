import * as THREE from "three";
import type { Pt } from "../../core/geometry.ts";
import type { Item } from "../../core/schema.ts";
import { localOutline } from "../../core/shape.ts";
import { colorIn3D, heightOf, materialOf } from "../../core/solid.ts";
import { bar, block, rod } from "./build.ts";
import type { Palette, Surface } from "./materials.ts";

export type Piece = Pick<Item, "type" | "label" | "layer" | "width" | "depth" | "shape" | "height" | "material" | "color" | "accent" | "design" | "style" | "model">;

export const shade = (hex: string, by: number) => {
  const c = new THREE.Color(hex);
  // Dark colors are lightened less, so they don't turn gray.
  const { l } = c.getHSL({ h: 0, s: 0, l: 0 });
  return `#${(by < 0 ? c.multiplyScalar(1 + by) : c.lerp(new THREE.Color("#ffffff"), by * Math.min(1, l * 1.6))).getHexString()}`;
};

/** Splits a length into parts of about `each` inches. */
export const split = (from: number, to: number, each: number): [number, number][] => {
  const n = Math.max(1, Math.round((to - from) / each));
  return Array.from({ length: n }, (_, k) => [from + ((to - from) * k) / n, from + ((to - from) * (k + 1)) / n]);
};

/** Moves each corner of a convex outline inward, `by` inches from both of its edges when they are square. */
export const inset = (outline: Pt[], by: number): Pt[] => outline.map((p, k) => {
  const to = (q: Pt): Pt => {
    const long = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
    const step = Math.min(by, long * 0.4) / long;
    return [(q[0] - p[0]) * step, (q[1] - p[1]) * step];
  };
  const [a, b] = [to(outline[(k + outline.length - 1) % outline.length]), to(outline[(k + 1) % outline.length])];
  return [p[0] + a[0] + b[0], p[1] + a[1] + b[1]];
});

export const scaled = (outline: Pt[], by: number): Pt[] => outline.map(([x, y]) => [x * by, y * by]);

/** A rectangle with rounded corners. */
export function rounded(w: number, d: number, radius: number): Pt[] {
  const r = Math.min(radius, w * 0.98, d * 0.98);
  const out: Pt[] = [];
  for (const [cx, cy, start] of [[-w + r, -d + r, Math.PI], [w - r, -d + r, Math.PI * 1.5], [w - r, d - r, 0], [-w + r, d - r, Math.PI / 2]]) {
    for (let a = 0; a <= 6; a++) out.push([cx + r * Math.cos(start + (a * Math.PI) / 12), cy + r * Math.sin(start + (a * Math.PI) / 12)]);
  }
  return out;
}

/** Sizes, colors and shortcuts shared by everything built from parts. */
export function createKit(i: Piece, paint: Palette) {
  const group = new THREE.Group();
  const kind = materialOf(i);
  const surface: Surface = kind === "wood" ? "grain" : kind;
  const color = colorIn3D(i);
  const swatch = i.design?.use === "swatch" ? i.design : undefined;
  const made = i.style?.trim ?? "wood";
  const main = paint(surface, color, swatch);
  // Wood and metal pieces are usually one color throughout, so the trim only differs if the photo showed it.
  const trimColor = i.accent ?? (surface === "grain" && made === "wood" ? color : made === "metal" ? "#2f3033" : "#4a3728");
  const trimSurface: Surface = made === "wood" ? "grain" : made;
  const add = (...m: THREE.Object3D[]) => { group.add(...m); };
  return {
    i, group, paint, add, main, kind, color,
    w: i.width / 2, d: i.depth / 2, H: heightOf(i), outline: localOutline(i),
    soft: paint(surface, shade(color, 0.06), swatch),
    dark: paint(surface, shade(color, -0.35)),
    trim: paint(trimSurface, trimColor),
    padded: kind === "fabric" || kind === "leather",
    box: (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, m: THREE.Material = main, round = 0) => add(block(x0, x1, y0, y1, z0, z1, m, round)),
    post: (x: number, z: number, y0: number, y1: number, r: number, m: THREE.Material, foot = r) => add(rod(x, z, y0, y1, r, m, foot)),
    bar: (a: [number, number, number], b: [number, number, number], r: number, m: THREE.Material, end = r) => add(bar(a, b, r, m, end)),
  };
}
export type Kit = ReturnType<typeof createKit>;

/** Stretches the finished piece the last little bit, so it always has exactly its stated size. */
export function fit(k: Kit): THREE.Group {
  const box = new THREE.Box3().setFromObject(k.group);
  const [cx, cz] = [(box.min.x + box.max.x) / 2, (box.min.z + box.max.z) / 2];
  const by = (want: number, now: number) => (now > 0.1 ? want / now : 1);
  const scale = new THREE.Vector3(by(k.i.width, box.max.x - box.min.x), by(k.H, box.max.y - box.min.y), by(k.i.depth, box.max.z - box.min.z));
  k.group.scale.copy(scale);
  k.group.position.set(-cx * scale.x, -box.min.y * scale.y, -cz * scale.z);
  const out = new THREE.Group();
  out.add(k.group);
  return out;
}
