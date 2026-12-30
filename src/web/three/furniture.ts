import * as THREE from "three";
import type { Pt } from "../../core/geometry.ts";
import type { Item } from "../../core/schema.ts";
import { localOutline, localParts } from "../../core/shape.ts";
import { colorIn3D, heightOf, isFixture, materialOf, modelOf } from "../../core/solid.ts";
import { block, rod, slab } from "./build.ts";
import { buildFixture } from "./fixtures.ts";
import type { Palette, Surface } from "./materials.ts";

type Piece = Pick<Item, "type" | "label" | "layer" | "width" | "depth" | "shape" | "height" | "material" | "color" | "accent" | "design">;

const shade = (hex: string, by: number) => {
  const c = new THREE.Color(hex);
  // Dark colors are lightened less, so they don't turn gray.
  const { l } = c.getHSL({ h: 0, s: 0, l: 0 });
  return `#${(by < 0 ? c.multiplyScalar(1 + by) : c.lerp(new THREE.Color("#ffffff"), by * Math.min(1, l * 1.6))).getHexString()}`;
};
const split = (from: number, to: number, each: number): [number, number][] => {
  const n = Math.max(1, Math.round((to - from) / each));
  return Array.from({ length: n }, (_, k) => [from + ((to - from) * k) / n, from + ((to - from) * (k + 1)) / n]);
};

/** Moves each corner of a convex outline inward, `by` inches from both of its edges when they are square. */
const inset = (outline: Pt[], by: number): Pt[] => outline.map((p, k) => {
  const to = (q: Pt): Pt => {
    const long = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
    const step = Math.min(by, long * 0.4) / long;
    return [(q[0] - p[0]) * step, (q[1] - p[1]) * step];
  };
  const [a, b] = [to(outline[(k + outline.length - 1) % outline.length]), to(outline[(k + 1) % outline.length])];
  return [p[0] + a[0] + b[0], p[1] + a[1] + b[1]];
});

/** A flat picture filling the piece from edge to edge, with the top of the picture at the back. */
function flat(outline: Pt[], y: number, material: THREE.Material): THREE.Mesh {
  const geometry = new THREE.ShapeGeometry(new THREE.Shape(outline.map(([x, z]) => new THREE.Vector2(x, -z))));
  const at = geometry.getAttribute("position");
  const [w, d] = [0, 1].map((k) => Math.max(...outline.map((p) => Math.abs(p[k]))));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(Array.from({ length: at.count }, (_, n) => [at.getX(n) / w / 2 + 0.5, at.getY(n) / d / 2 + 0.5]).flat(), 2));
  geometry.setAttribute("uv1", new THREE.Float32BufferAttribute(Array.from({ length: at.count }, (_, n) => [at.getX(n), at.getY(n)]).flat(), 2));
  geometry.rotateX(-Math.PI / 2).translate(0, y, 0);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.receiveShadow = true;
  return mesh;
}

/** Builds a piece centered on 0, 0 with its front toward +z, inside its width, depth and height. */
export function buildFurniture(i: Piece, paint: Palette): THREE.Group {
  const model = modelOf(i);
  if (isFixture(model)) return buildFixture(model, i, paint);
  const out = new THREE.Group();
  const add = (...m: THREE.Mesh[]) => { out.add(...m); };
  const H = heightOf(i);
  const color = colorIn3D(i);
  const kind = materialOf(i);
  const surface: Surface = kind === "wood" ? "grain" : kind;
  const swatch = i.design?.use === "swatch" ? i.design : undefined;
  const main = paint(surface, color, swatch);
  const dark = paint(i.accent ? "painted" : "grain", i.accent ?? "#4a3728");
  const steel = i.accent ? dark : paint("metal", "#8d9094");
  const [w, d] = [i.width / 2, i.depth / 2];
  const outline = localOutline(i);
  const plain = !i.shape || i.shape.kind === "rect";

  /** Legs near the corners, or one pedestal under a round top. */
  function legs(top: number, thick: number, material = main) {
    if (i.shape?.kind === "round") {
      const r = Math.min(w, d);
      add(rod(0, 0, 0.8, top, Math.max(1.2, r * 0.1), material), rod(0, 0, 0, 0.9, r * 0.5, material, r * 0.55));
      return;
    }
    const spots: Pt[] = [];
    for (const p of localParts(i)) for (const q of inset(p, thick + 1)) if (!spots.some((s) => Math.hypot(s[0] - q[0], s[1] - q[1]) < 10)) spots.push(q);
    for (const [x, z] of spots) add(rod(x, z, 0, top, thick / 2, material, thick / 2.6));
  }

  function sofa() {
    const s = i.shape?.kind === "sectional" ? i.shape : undefined;
    if (!plain && !s) {
      // Round and corner seats: a base, one cushion, and nothing taller than the seat.
      add(slab(outline, 1.5, H * 0.45, main, 1), slab(outline, H * 0.45, H * 0.6, main, 2));
      return;
    }
    const B = s?.back ?? i.depth;
    const seat = Math.min(17, H * 0.5);
    const armTop = Math.min(24, H * 0.75);
    const arm = Math.min(6, i.width * 0.12);
    const back = Math.min(8, B * 0.22);
    const cushion = paint(surface, shade(color, 0.06), swatch);
    const front = -d + B;
    add(slab(outline, 2, seat - 4.5, main, 0.6));
    for (const p of localParts(i)) for (const [x, z] of inset(p, 2.5)) add(rod(x, z, 0, 2.2, 1, dark));
    add(block(-w, w, 2, H - 2.5, -d, -d + back, main, 2));

    const sides = (["left", "right"] as const).map((side) => {
      const part = s?.[side];
      const sign = side === "left" ? -1 : 1;
      const x = (a: number, b: number): [number, number] => (sign < 0 ? [-w + a, -w + b] : [w - b, w - a]);
      if (!part) {
        add(block(...x(0, arm), 2, armTop, -d, front, main, 2));
        return arm;
      }
      const end = -d + (part.length ?? i.depth);
      // A deep side part is a turned sofa with its own back. A narrower one is a chaise.
      if (part.width >= B - 1 && end - front > 24) {
        add(block(...x(0, back), 2, H - 2.5, -d, end, main, 2), block(...x(0, part.width), 2, armTop, end - arm, end, main, 2));
        for (const [a, b] of split(-d + back, end - arm, 27)) {
          add(block(...x(back + 0.2, part.width), seat - 5, seat + 1, a + 0.15, b - 0.15, cushion, 1.8));
          if (a > front - 12) add(block(...x(back - 1, back + 5.5), seat + 0.5, H, a + 0.4, b - 0.4, cushion, 2.4));
        }
      } else {
        add(block(...x(0, arm), 2, armTop, -d, front, main, 2));
        add(block(...x(arm + 0.2, part.width - 0.2), seat - 5, seat + 1, -d + back, end, cushion, 1.8));
        add(block(...x(arm + 0.6, part.width - 0.6), seat + 0.5, H, -d + back - 1, -d + back + 5.5, cushion, 2.4));
      }
      return part.width;
    });
    for (const [a, b] of split(-w + sides[0], w - sides[1], 27)) {
      add(block(a + 0.15, b - 0.15, seat - 5, seat + 1, -d + back, front, cushion, 1.8));
      add(block(a + 0.5, b - 0.5, seat + 0.5, H, -d + back - 1, -d + back + 5.5, cushion, 2.4));
    }
  }

  function bed() {
    const linen = paint("fabric", "#f3f0ea");
    const duvet = paint("fabric", "#e6e1d8");
    const top = Math.min(24, H * 0.62);
    const head = Math.min(3.5, i.depth * 0.06);
    add(block(-w, w, 0, H, -d, -d + head, main, 1.5));
    add(block(-w + 0.8, w - 0.8, 3, top * 0.5, -d + head, d - 0.4, main, 1));
    for (const x of [-w + 4, w - 4]) add(rod(x, d - 5, 0, 3.2, 1.2, dark));
    add(block(-w + 1, w - 1, top * 0.48, top - 1.2, -d + head, d - 0.8, linen, 2.5));
    add(block(-w + 0.3, w - 0.3, top * 0.62, top, -d + head + i.depth * 0.27, d - 0.2, duvet, 2.5));
    add(block(-w + 0.1, w - 0.1, top * 0.6, top + 0.5, d - i.depth * 0.24, d - i.depth * 0.06, main, 2));
    const count = i.width >= 50 ? 2 : 1;
    const span = (i.width - 5) / count;
    for (let k = 0; k < count; k++) {
      const x = -w + 2.5 + span * k;
      add(block(x + 1, x + span - 1, top - 1.5, top + 4, -d + head + 1.5, -d + head + 17, linen, 2.7));
    }
  }

  /** A box on legs with rows of drawers or doors on the front. */
  function cabinet(rows: number, columns: number, foot: number) {
    add(slab(outline, H - 1.1, H, main, 0.3));
    const body = slab(plain ? [[-w + 0.4, -d], [w - 0.4, -d], [w - 0.4, d - 1.2], [-w + 0.4, d - 1.2]] : inset(outline, 0.6), foot, H - 1.1, main, 0.2);
    add(body);
    legs(foot + 0.2, 1.8, dark);
    if (!plain) return;
    const face = paint(surface, shade(color, 0.05));
    const high = (H - 1.6 - foot) / rows;
    const wide = (i.width - 1.6) / columns;
    for (let r = 0; r < rows; r++) for (let c = 0; c < columns; c++) {
      const [x, y] = [-w + 0.8 + c * wide, foot + 0.3 + r * high];
      add(block(x + 0.15, x + wide - 0.15, y + 0.15, y + high - 0.15, d - 1.3, d - 0.55, face, 0.2));
      const grip = Math.min(5, wide * 0.3);
      add(block(x + wide / 2 - grip / 2, x + wide / 2 + grip / 2, y + high * 0.62, y + high * 0.62 + 0.45, d - 0.6, d - 0.02, steel, 0.15));
    }
  }

  function table(thick: number, leg: number) {
    add(slab(outline, H - thick, H, main, 0.35));
    legs(H - thick, leg, kind === "wood" ? main : dark);
  }

  function desk() {
    table(1.3, 2);
    if (!plain || i.width < 45 || H < 20) return;
    const face = paint(surface, shade(color, 0.05));
    const x0 = w - 17;
    add(block(x0, w - 1, 3, H - 1.3, -d + 1, d - 2, main, 0.2));
    for (let k = 0; k < 3; k++) {
      const high = (H - 4.8) / 3;
      const y = 3.2 + k * high;
      add(block(x0 + 0.3, w - 1.3, y + 0.15, y + high - 0.15, d - 2.1, d - 1.4, face, 0.2), block(x0 + 6, w - 7, y + high * 0.65, y + high * 0.65 + 0.4, d - 1.5, d - 1, steel, 0.15));
    }
  }

  function chair() {
    const seat = Math.min(18, H * 0.55);
    add(slab(outline, seat - 1.6, seat, main, 0.7));
    for (const x of [-w + 1.2, w - 1.2]) add(rod(x, d - 1.6, 0, seat - 1, 0.8, main, 0.6), block(x - 0.8, x + 0.8, 0, H, -d + 0.1, -d + 1.6, main, 0.3));
    for (const y of [0.45, 0.72, 0.98]) add(block(-w + 1, w - 1, seat + (H - seat) * y - 3, seat + (H - seat) * y, -d + 0.4, -d + 1.3, main, 0.35));
  }

  function shelves() {
    add(block(-w, -w + 0.9, 0, H, -d, d, main), block(w - 0.9, w, 0, H, -d, d, main), block(-w + 0.9, w - 0.9, 0, H, -d, -d + 0.4, main));
    const levels = Math.max(2, Math.round(H / 13));
    const inks = ["#7b3f35", "#2f4858", "#c9b27c", "#5d6b4e", "#d8d2c4", "#8a5a44", "#3b3a45"];
    for (let k = 0; k <= levels; k++) {
      const y = k === 0 ? 1.5 : (H * k) / levels - 0.9;
      add(block(-w + 0.9, w - 0.9, y, y + 0.9, -d + 0.4, d - 0.1, main));
      if (k === levels) break;
      const room = (H * (k + 1)) / levels - 0.9 - y - 0.9;
      const fill = 0.35 + (((k * 7) % 5) / 5) * 0.5;
      let x = -w + 1.4;
      for (let n = 0; x < -w + 1.4 + (i.width - 3) * fill; n++) {
        const t = 0.8 + ((n * 13 + k * 5) % 7) * 0.13;
        if (x + t > w - 1.2) break;
        add(block(x, x + t, y + 0.9, y + 0.9 + room * (0.6 + ((n * 5 + k) % 6) * 0.05), -d + 0.8, Math.min(d - 0.6, -d + 9), paint("painted", inks[(n * 3 + k) % inks.length])));
        x += t + 0.04;
      }
    }
  }

  switch (model) {
    case "sofa":
    case "armchair": sofa(); break;
    case "bed": bed(); break;
    case "coffee-table": table(1.6, 2.4); if (plain && H > 14) add(block(-w + 2.5, w - 2.5, 5, 5.9, -d + 2.5, d - 2.5, main, 0.2)); break;
    case "dining-table": table(1.6, 3); break;
    case "desk": desk(); break;
    case "nightstand": cabinet(2, 1, Math.min(5, H * 0.2)); break;
    case "dresser": cabinet(H > 42 ? 5 : 3, i.width > 40 ? 2 : 1, Math.min(4, H * 0.15)); break;
    case "tv-stand": cabinet(1, Math.max(1, Math.round(i.width / 20)), Math.min(5, H * 0.25)); break;
    case "bookshelf": shelves(); break;
    case "chair": chair(); break;
    case "rug": {
      if (i.design?.use === "whole") {
        add(slab(outline, 0, H * 0.55, paint("fabric", shade(color, -0.25))));
        const deep = /shag|plush|fluffy|sheepskin|\bfur\b/i.test(i.label);
        add(flat(outline, H * 0.56, paint(deep ? "tufts-0" : "fabric", color, i.design)));
        // Thin layers with gaps between the tufts, so a deep pile looks soft up close.
        if (deep) (["tufts-1", "tufts-2", "tufts-3", "tufts-4"] as const).forEach((s, k) => add(flat(outline, H * (0.67 + 0.11 * k), paint(s, color, i.design))));
        break;
      }
      add(slab(outline, 0, H * 0.8, main));
      const round = i.shape?.kind === "round";
      const k = Math.max(0.6, 1 - 8 / Math.min(i.width, i.depth));
      if (plain || round) add(slab(outline.map(([x, y]): Pt => [x * k, y * k]), 0, H, paint(surface, shade(color, 0.22))));
      break;
    }
    default: add(slab(outline, 0, H, main, Math.min(1.2, H * 0.1)));
  }
  return out;
}
