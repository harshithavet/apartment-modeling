import type { Pt } from "../../core/geometry.ts";
import { localParts } from "../../core/shape.ts";
import type { StyleOf } from "../../core/style.ts";
import type * as THREE from "three";
import { panel, slab, tufted } from "./build.ts";
import { inset, rounded, scaled, shade, split, type Kit } from "./kit.ts";

const isPlain = (k: Kit) => !k.i.shape || k.i.shape.kind === "rect";
const spots = (k: Kit, by: number): Pt[] => {
  const kind = k.i.shape?.kind;
  if (kind === "round" || kind === "barrel") return ([[-0.6, -0.6], [0.6, -0.6], [0.6, 0.6], [-0.6, 0.6]] as Pt[]).map(([x, z]) => [x * k.w, z * k.d]);
  const out: Pt[] = [];
  for (const p of localParts(k.i)) for (const q of inset(p, by)) if (!out.some((s) => Math.hypot(s[0] - q[0], s[1] - q[1]) < 10)) out.push(q);
  return out;
};

type Handle = StyleOf<"storage">["handles"];
/** A drawer or door front with its handle. `hinge` puts a door's handle on one side. */
function face(k: Kit, x0: number, x1: number, y0: number, y1: number, z: number, handle: Handle, hinge?: "left" | "right") {
  k.box(x0 + 0.12, x1 - 0.12, y0 + 0.12, y1 - 0.12, z - 0.75, z, k.soft, 0.18);
  if (handle === "none") return;
  const [cx, cy] = [(x0 + x1) / 2, (y0 + y1) / 2];
  const m = k.i.accent ? k.trim : k.paint("metal", "#77797d");
  const at = hinge ? (hinge === "left" ? x1 - 1.8 : x0 + 1.8) : cx;
  if (handle === "knob") for (const x of hinge ? [at] : x1 - x0 > 26 ? [cx - (x1 - x0) / 4, cx + (x1 - x0) / 4] : [at]) k.bar([x, cy, z - 0.1], [x, cy, z + 0.75], 0.35, m, 0.6);
  else if (hinge) k.box(at - 0.25, at + 0.25, cy - Math.min(4, (y1 - y0) * 0.25), cy + Math.min(4, (y1 - y0) * 0.25), z, z + 0.75, m, 0.2);
  else {
    const half = Math.min(handle === "cup" ? 1.8 : 3.5, (x1 - x0) * 0.2);
    k.box(at - half, at + half, cy - (handle === "cup" ? 0.7 : 0.25), cy + (handle === "cup" ? 0.5 : 0.25), z, z + (handle === "cup" ? 1 : 0.75), m, handle === "cup" ? 0.45 : 0.2);
  }
}

export function table(k: Kit, s: StyleOf<"table">) {
  const { w, d, H, i, main, trim } = k;
  const plain = isPlain(k);
  const thick = Math.min(H * 0.16, s.top === "thick" ? 2.6 : 1.1);
  const top = plain && s.corners === "rounded" ? rounded(w, d, Math.min(w, d) * 0.28) : k.outline;
  const legs = i.accent || k.kind === "glass" || k.kind === "stone" || s.trim === "metal" ? trim : main;
  k.add(slab(top, H - thick, H, main, s.top === "thick" ? 0.5 : 0.3));
  const under = H - thick;
  const r = Math.min(w, d);
  const sides = s.storage === "left" || s.storage === "right" || s.storage === "both";
  if (["straight", "tapered", "angled"].includes(s.base) && s.storage !== "drawers" && plain && k.kind !== "glass") {
    // The frame just under the top.
    for (const z of [-d + 2.2, d - 3]) k.box(-w + 3, w - 3, under - 2.4, under, z, z + 0.8, legs);
    for (const x of [-w + 2.2, w - 3]) k.box(x, x + 0.8, under - 2.4, under, -d + 3, d - 3, legs);
  }
  const leg = Math.min(2.6, Math.max(1.3, H * 0.075));
  if (s.base === "straight") for (const [x, z] of spots(k, 0.7 + leg / 2)) k.box(x - leg / 2, x + leg / 2, 0, under, z - leg / 2, z + leg / 2, legs, 0.15);
  if (s.base === "tapered") for (const [x, z] of spots(k, 0.8 + leg / 2)) k.bar([x, 0, z], [x, under, z], leg * 0.28, legs, leg * 0.55);
  if (s.base === "angled") for (const [x, z] of spots(k, 1)) k.bar([x, 0, z], [x - Math.sign(x) * Math.min(5, w * 0.25), under, z - Math.sign(z) * Math.min(4, d * 0.25)], leg * 0.3, legs, leg * 0.6);
  if (s.base === "hairpin") for (const [x, z] of spots(k, 1.4)) for (const [dx, dz] of [[3, 0], [0, 3]]) k.bar([x, 0.2, z], [x - Math.sign(x) * (1 + dx), under, z - Math.sign(z) * (1 + dz)], 0.25, trim);
  if (s.base === "pedestal") {
    const posts = !plain || i.width < i.depth * 1.6 ? [0] : [-w * 0.5, w * 0.5];
    for (const x of posts) {
      k.post(x, 0, 1.2, under, Math.max(1.4, r * 0.11), legs);
      k.post(x, 0, 0, 1.4, r * 0.5, legs, r * 0.58);
      k.post(x, 0, under - 1.2, under, r * 0.35, legs);
    }
  }
  if (s.base === "drum") {
    const base = k.outline.map(([x, z]): Pt => [x * 0.42, z * 0.42]);
    if (plain) k.add(slab(scaled(k.outline, 0.6), 0, under, legs, 0.6));
    else k.post(0, 0, 0, under, r * 0.24, legs, Math.max(...base.map((p) => Math.abs(p[1]))) * 1.35);
  }
  if (s.base === "cross") {
    const long = i.width >= i.depth;
    const reach = (long ? d : w) - 1.6;
    for (const side of [-1, 1]) {
      const at = side * (long ? w : d) * 0.72;
      for (const lean of [-1, 1]) k.bar(long ? [at, 0.6, -reach * lean] : [-reach * lean, 0.6, at], long ? [at, under, reach * lean] : [reach * lean, under, at], leg * 0.5, legs);
    }
    const rail = (long ? w : d) * 0.72;
    k.bar(long ? [-rail, under / 2, 0] : [0, under / 2, -rail], long ? [rail, under / 2, 0] : [0, under / 2, rail], leg * 0.4, legs);
  }
  if (s.base === "sled") for (const x of [-w + 2.4, w - 2.4]) {
    k.box(x - 0.6, x + 0.6, 0, 1.2, -d + 1.2, d - 1.2, legs, 0.15);
    k.box(x - 0.6, x + 0.6, under - 1.2, under, -d + 1.2, d - 1.2, legs, 0.15);
    for (const z of [-d + 1.8, d - 1.8]) k.box(x - 0.6, x + 0.6, 1, under - 1, z - 0.6, z + 0.6, legs, 0.15);
  }
  if (s.base === "panel") for (const x of [-w + 0.1, w - 0.1 - thick]) k.box(x, x + thick, 0, under + 0.1, -d + 0.1, d - 0.1, main, 0.2);
  if (!plain) return;
  const edge = 1.2 + (s.base === "panel" ? thick : ["straight", "tapered", "sled"].includes(s.base) ? leg : 2);
  if (s.storage === "drawers") {
    const high = Math.min(5, H * 0.22);
    k.box(-w + edge, w - edge, under - high, under, -d + 1.5, d - 1.6, main);
    for (const [a, b] of split(-w + edge + 0.2, w - edge - 0.2, i.width > 50 ? i.width / 3 : 30)) face(k, a, b, under - high + 0.1, under - 0.1, d - 1, "bar");
  }
  if (s.storage === "shelf" && H > 9) k.box(-w + edge * 0.8, w - edge * 0.8, H * 0.24, H * 0.24 + 0.9, -d + 1.4, d - 1.4, main, 0.2);
  // As seen by someone sitting at the desk, facing it.
  if (sides) for (const side of ["left", "right"]) {
    if (s.storage !== "both" && s.storage !== side) continue;
    const wide = Math.min(17, i.width * 0.32);
    const [a, b] = side === "left" ? [-w + edge * 0.6, -w + edge * 0.6 + wide] : [w - edge * 0.6 - wide, w - edge * 0.6];
    const low = s.base === "panel" ? 0.6 : 2.6;
    k.box(a, b, low, under, -d + 1.2, d - 1.6, main, 0.15);
    for (const [y0, y1] of split(low + 0.2, under - 0.2, (under - low) / 3)) face(k, a + 0.1, b - 0.1, y0, y1, d - 0.9, "bar");
  }
}

export function storage(k: Kit, s: StyleOf<"storage">) {
  const { w, d, H, main, trim, dark } = k;
  if (!isPlain(k)) {
    k.add(slab(scaled(k.outline, 0.97), 0.5, H - 1, main, 0.3), slab(k.outline, H - 1.1, H, main, 0.3));
    return;
  }
  const foot = s.base === "plinth" ? 0 : Math.min(s.base === "sled" ? 6 : 5, H * 0.2);
  if (s.base === "straight") for (const [x, z] of inset(k.outline, 1.4)) k.box(x - 0.9, x + 0.9, 0, foot + 0.2, z - 0.9, z + 0.9, trim, 0.15);
  if (s.base === "tapered") for (const [x, z] of inset(k.outline, 2.4)) k.bar([x + Math.sign(x) * 0.8, 0, z + Math.sign(z) * 0.8], [x, foot + 0.2, z], 0.5, trim, 1);
  if (s.base === "sled") for (const x of [-w + 1, w - 1]) {
    k.box(x - 0.5, x + 0.5, 0, 1, -d + 0.6, d - 1.4, trim);
    for (const z of [-d + 1.1, d - 1.9]) k.box(x - 0.5, x + 0.5, 0, foot + 0.2, z - 0.5, z + 0.5, trim);
  }
  const t = 0.9;
  const z = d - 0.8;
  k.box(-w, w, H - 1.1, H, -d, d, main, 0.2);
  k.box(-w + 0.2, -w + 0.2 + t, foot, H - 1, -d, z - 0.1, main);
  k.box(w - 0.2 - t, w - 0.2, foot, H - 1, -d, z - 0.1, main);
  k.box(-w + 0.8, w - 0.8, foot, H - 1, -d, -d + 0.5, s.front === "drawers" || s.front === "doors" ? main : dark);
  const [x0, x1, y0, y1] = [-w + 0.4, w - 0.4, foot + (s.base === "plinth" ? 2.4 : 0), H - 1.2];
  k.box(x0, x1, foot, y0 + t, -d + 0.2, z - (s.base === "plinth" ? 0.6 : 0.1), main);
  const columns = split(x0, x1, (x1 - x0) / Number(s.columns));
  const rows = split(y0, y1, (y1 - y0) / Number(s.rows));
  for (const [a] of columns.slice(1)) if (s.front !== "sides") k.box(a - t / 2, a + t / 2, y0, y1, -d + 0.4, z - 0.4, main);

  const open = (a: number, b: number, bottom: number, top: number, levels: number, seed: number) => split(bottom, top, (top - bottom) / Math.max(1, levels)).forEach(([y, next], n) => {
    k.box(a, b, y, y + t, -d + 0.4, z - 0.3, main);
    // A few books and boxes, so shelves read as shelves.
    const inks = ["#7b3f35", "#2f4858", "#c9b27c", "#5d6b4e", "#d8d2c4", "#8a5a44"];
    const room = next - y - t - 0.6;
    if (room < 5 || d < 4.5) return;
    let x = a + 1;
    for (let m = 0; m < 4 + ((n * 3 + seed) % 5) && x < b - 3; m++) {
      const thick = 0.9 + ((m * 13 + n * 5 + seed) % 7) * 0.15;
      k.box(x, x + thick, y + t, y + t + Math.min(room, 7 + ((m * 5 + n) % 5) * 0.8), -d + 1, Math.min(z - 1.4, -d + 8), k.paint("painted", inks[(n * 3 + m + seed) % inks.length]));
      x += thick + 0.05;
    }
  });
  const doors = (a: number, b: number, bottom: number, top: number) => {
    if (b - a > 25) { face(k, a, (a + b) / 2, bottom, top, z, s.handles, "left"); face(k, (a + b) / 2, b, bottom, top, z, s.handles, "right"); }
    else face(k, a, b, bottom, top, z, s.handles, a + b > 0 ? "right" : "left");
  };
  if (s.front === "drawers") for (const [a, b] of columns) for (const [c, e] of rows) face(k, a, b, c, e, z, s.handles);
  if (s.front === "doors") for (const [a, b] of columns) doors(a, b, y0, y1);
  if (s.front === "open") columns.forEach(([a, b], n) => open(a, b, y0, y1, rows.length, n));
  if (s.front === "mixed") {
    const mid = y0 + (y1 - y0) * 0.36;
    columns.forEach(([a, b], n) => { doors(a, b, y0, mid); open(a, b, mid, y1, Math.max(1, rows.length - 1), n); });
  }
  if (s.front === "sides") {
    const wide = (x1 - x0) * 0.29;
    for (const [a, b] of [[x0, x0 + wide], [x1 - wide, x1]]) {
      k.box(a > 0 ? a - t : b, a > 0 ? a : b + t, y0, y1, -d + 0.4, z - 0.4, main);
      doors(a, b, y0, y1);
    }
    open(x0 + wide + t, x1 - wide - t, y0, y1, Math.min(3, rows.length), 2);
  }
}

export function bed(k: Kit, s: StyleOf<"bed">) {
  const { w, d, H, main, soft, dark, trim, paint } = k;
  const linen = paint("fabric", "#f3f0ea");
  const duvet = paint("fabric", "#e6e1d8");
  const head = s.headboard === "none" ? 0 : Math.min(k.padded ? 4 : 2.6, d * 0.08);
  const tail = s.footboard === "none" ? 0 : 2;
  const top = s.headboard === "none" ? H : Math.min(25, Math.max(14, H * 0.55));
  const rail = top - 10.5;
  const wing = s.headboard === "wing" ? 2.4 : 0;
  const [z0, z1] = [-d + head, d - tail];
  const low = s.base === "legs" ? Math.min(6, rail * 0.45) : 0;
  k.box(-w + wing * 0.4, w - wing * 0.4, low, rail + 1, z0, z1, main, k.padded ? 1.2 : 0.3);
  if (s.base === "legs") for (const x of [-w + 2.5, w - 2.5]) for (const z of [-d + 3, d - 3 - tail]) k.bar([x, 0, z], [x, low + 0.3, z], 0.8, trim, 1.1);
  if (s.base === "drawers") {
    const count = s.footboard === "none" ? 2 : 0;
    if (count) for (const [a, b] of split(-w + 1, w - 1, k.i.width / 2)) face(k, a, b, 1.4, rail, z1 + 0.7, "bar");
    for (const side of [-1, 1]) for (const [a, b] of split(z0 + k.i.depth * 0.35, z1 - 1, 26)) k.box(side < 0 ? -w - 0.5 : w - 0.2, side < 0 ? -w + 0.2 : w + 0.5, 1.4, rail, a + 0.2, b - 0.2, soft, 0.15);
  }
  // Mattress, cover, folded blanket and pillows.
  k.box(-w + 1.2, w - 1.2, rail, top - 0.8, z0, z1 - 0.8, linen, 2.4);
  k.box(-w + 0.5, w - 0.5, rail + 2.6, top, z0 + k.i.depth * 0.27, z1 - 0.3, duvet, 2.5);
  const count = k.i.width >= 50 ? 2 : 1;
  for (const [a, b] of split(-w + 2.5, w - 2.5, (k.i.width - 5) / count)) k.box(a + 1, b - 1, top - 1.4, top + 4, z0 + 1.2, z0 + 17, linen, 2.7);

  const board = (z: number, height: number, thick: number, front: boolean) => {
    const plate = (points: Pt[], m: THREE.Material = main, soften = k.padded ? 1.3 : 0.4) => k.add(panel("z", points, z, z + thick, m, soften));
    const kind = front ? (["slats", "rods"].includes(s.headboard) ? s.headboard : "panel") : s.headboard;
    if (kind === "arched") plate([[-w, 0], ...Array.from({ length: 25 }, (_, n): Pt => { const t = n / 12 - 1; return [w * t, height - (height - top) * 0.45 * (1 - Math.sqrt(Math.max(0, 1 - t * t * 0.98)))]; }), [w, 0]]);
    else if (kind === "slats" || kind === "rods") {
      const m = kind === "rods" ? trim : main;
      const r = kind === "rods" ? 0.7 : 1.1;
      for (const x of [-w + r, w - r]) k.box(x - r, x + r, 0, height, z, z + Math.min(thick, r * 2), m, 0.3);
      k.box(-w, w, height - r * 2.4, height, z, z + Math.min(thick, r * 2), m, 0.3);
      k.box(-w, w, rail, rail + r * 2, z, z + Math.min(thick, r * 2), m, 0.3);
      for (const [a, b] of split(-w + 3, w - 3, kind === "rods" ? 6 : 5)) kind === "rods" ? k.post((a + b) / 2, z + 0.7, rail, height - 0.6, 0.35, m) : k.box((a + b) / 2 - 1, (a + b) / 2 + 1, rail, height - 0.6, z + 0.4, z + 1.2, m, 0.2);
      return;
    } else plate([[-w, 0], [w, 0], [w, height], [-w, height]]);
    if (front) return;
    const [x0, x1, y0, y1, face] = [-w + 1.5 + wing, w - 1.5 - wing, top + 0.5, height - 1.5, z + thick - 0.1];
    if (y1 - y0 < 4) return;
    const crown = kind === "arched" ? y1 - (height - top) * 0.3 : y1;
    if (s.surface === "buttons") k.add(...tufted(x0, x1, y0, crown, face, main, dark));
    if (s.surface === "channels") for (const [a, b] of split(x0, x1, 5.5)) k.box(a + 0.06, b - 0.06, y0 - 4, crown, face - 1.4, face + 1.1, soft, 1.1);
    if (s.surface === "panels") for (const [a, b] of split(x0, x1, 18)) k.box(a + 0.9, b - 0.9, y0, crown, face - 0.3, face + 0.45, paint(k.kind === "wood" ? "grain" : k.kind, shade(k.color, -0.08)), 0.3);
  };
  if (head) board(-d, H, head, false);
  if (tail) board(d - tail, s.footboard === "high" ? Math.min(H * 0.75, top + 8) : Math.max(8, rail + 5), tail, true);
  if (wing) for (const x of [-w, w - wing]) k.add(panel("x", [[-d, 0], [-d, H], [-d + head + 6, H - 1.5], [-d + head + 9, top + 4], [-d + head + 9, 0]], x, x + wing, main, 0.9));
}
